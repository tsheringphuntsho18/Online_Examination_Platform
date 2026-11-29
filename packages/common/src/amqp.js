// RabbitMQ helper: connect with retry + auto-reconnect, durable topic exchange, durable queues,
// manual ack, retry queue (per-message TTL) + dead-letter queue, publisher confirms,
// and W3C trace-context propagation through message headers (inject on publish, extract on consume).
import { randomUUID } from 'node:crypto';
import amqp from 'amqplib';
import { context, propagation, trace, SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { getContext, runWithContext } from './context.js';
import { retryForever, sleep } from './retry.js';
import { unavailable } from './errors.js';
import { QUEUES } from './topology.js';

const tracer = trace.getTracer('@exam/common/amqp');

export function createAmqp({ url, exchange, service, logger, metrics, prefetch, maxRetries, retryDelayMs }) {
  let conn = null;
  let pubCh = null;
  let closing = false;
  let connecting = null;
  let inFlight = 0;
  const consumers = []; // { queue, bindings, handler, prefetch, ch, tag }

  const published = metrics.counter({
    name: 'amqp_messages_published_total',
    help: 'Messages published to RabbitMQ',
    labelNames: ['routing_key', 'result'],
  });
  const consumed = metrics.counter({
    name: 'amqp_messages_consumed_total',
    help: 'Messages consumed, by outcome (ack|retry|dead)',
    labelNames: ['queue', 'outcome'],
  });
  const handling = metrics.histogram({
    name: 'amqp_message_handling_duration_seconds',
    help: 'Time spent handling one message',
    labelNames: ['queue'],
    buckets: [0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  });

  /** Declare <queue>, <queue>.retry, <queue>.dlq and the bindings (idempotent; arguments must never change). */
  async function declareQueue(ch, queue, bindings) {
    const dlq = `${queue}.dlq`;
    await ch.assertQueue(dlq, { durable: true });
    // Messages sit in <queue>.retry until their per-message TTL expires, then dead-letter back.
    await ch.assertQueue(`${queue}.retry`, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': queue },
    });
    await ch.assertQueue(queue, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': dlq },
    });
    for (const key of bindings) await ch.bindQueue(queue, exchange, key);
  }

  async function setupConsumer(c) {
    const ch = await conn.createChannel();
    await ch.prefetch(c.prefetch);
    await declareQueue(ch, c.queue, c.bindings);
    const { consumerTag } = await ch.consume(c.queue, (msg) => onMessage(c, ch, msg), { noAck: false });
    c.ch = ch;
    c.tag = consumerTag;
    logger.info({ queue: c.queue, bindings: c.bindings }, 'consumer started');
  }

  async function connectOnce() {
    const connection = await amqp.connect(url, { clientProperties: { connection_name: service } });
    connection.on('error', (err) => logger.warn({ err: { message: err.message } }, 'amqp connection error'));
    connection.on('close', () => {
      conn = null;
      pubCh = null;
      for (const c of consumers) c.ch = null;
      if (!closing) {
        logger.warn('amqp connection closed, reconnecting');
        connect();
      }
    });
    conn = connection;
    const ch = await connection.createConfirmChannel();
    ch.on('error', (err) => logger.warn({ err: { message: err.message } }, 'amqp publish channel error'));
    ch.on('close', () => {
      if (!closing && conn === connection) connection.close().catch(() => {}); // forces a full reconnect
    });
    await ch.assertExchange(exchange, 'topic', { durable: true });
    for (const [queue, bindings] of Object.entries(QUEUES)) await declareQueue(ch, queue, bindings);
    pubCh = ch;
    for (const c of consumers) await setupConsumer(c);
    logger.info({ exchange }, 'amqp connected');
  }

  function connect() {
    if (connecting) return connecting;
    connecting = retryForever(
      async () => {
        try {
          await connectOnce();
        } catch (err) {
          if (conn) await conn.close().catch(() => {});
          conn = null;
          pubCh = null;
          throw err;
        }
      },
      { logger, what: 'amqp connect', isStopped: () => closing },
    ).finally(() => {
      connecting = null;
    });
    return connecting;
  }

  /** Low-level confirmed publish. */
  function rawPublish(exch, routingKey, content, options) {
    if (!pubCh) return Promise.reject(unavailable('Message broker not connected'));
    return new Promise((resolve, reject) => {
      try {
        pubCh.publish(exch, routingKey, content, options, (err) => (err ? reject(err) : resolve()));
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Publish an event to the topic exchange with publisher confirms.
   * Resolves once the broker confirmed; rejects if not connected / nacked.
   */
  async function publish(routingKey, data, { eventId = randomUUID(), headers = {} } = {}) {
    const envelope = { eventId, type: routingKey, occurredAt: new Date().toISOString(), source: service, data };
    return tracer.startActiveSpan(
      `${exchange} publish ${routingKey}`,
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'rabbitmq',
          'messaging.operation.type': 'publish',
          'messaging.destination.name': exchange,
          'messaging.rabbitmq.destination.routing_key': routingKey,
          'messaging.message.id': eventId,
        },
      },
      async (span) => {
        const { requestId } = getContext();
        const msgHeaders = { ...headers, 'x-request-id': requestId };
        propagation.inject(context.active(), msgHeaders); // traceparent / tracestate
        try {
          await rawPublish(exchange, routingKey, Buffer.from(JSON.stringify(envelope)), {
            persistent: true,
            contentType: 'application/json',
            messageId: eventId,
            timestamp: Math.floor(Date.now() / 1000),
            appId: service,
            headers: msgHeaders,
          });
          published.inc({ routing_key: routingKey, result: 'ok' });
          return envelope;
        } catch (err) {
          published.inc({ routing_key: routingKey, result: 'error' });
          span.recordException(err);
          span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
          throw err;
        } finally {
          span.end();
        }
      },
    );
  }

  async function onMessage(c, ch, msg) {
    if (!msg) {
      logger.warn({ queue: c.queue }, 'consumer cancelled by broker');
      return;
    }
    inFlight++;
    const headers = msg.properties.headers || {};
    const parent = propagation.extract(context.active(), headers);
    const stopTimer = handling.startTimer({ queue: c.queue });
    await context.with(parent, () =>
      tracer.startActiveSpan(
        `${c.queue} process`,
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'rabbitmq',
            'messaging.operation.type': 'process',
            'messaging.destination.name': c.queue,
            'messaging.rabbitmq.destination.routing_key': msg.fields.routingKey,
            'messaging.message.id': msg.properties.messageId,
          },
        },
        (span) =>
          runWithContext({ requestId: headers['x-request-id'] || msg.properties.messageId }, async () => {
            let envelope;
            try {
              envelope = JSON.parse(msg.content.toString());
            } catch (err) {
              logger.error({ queue: c.queue, err: { message: err.message } }, 'unparseable message, dead-lettering');
              await settle(c, ch, msg, 'dead', err);
              span.end();
              return;
            }
            try {
              await c.handler(envelope, { routingKey: msg.fields.routingKey, headers, redelivered: msg.fields.redelivered });
              ch.ack(msg);
              consumed.inc({ queue: c.queue, outcome: 'ack' });
            } catch (err) {
              const attempt = Number(headers['x-retry-count'] || 0);
              const outcome = attempt < maxRetries ? 'retry' : 'dead';
              logger.error(
                { queue: c.queue, event_id: envelope.eventId, attempt, outcome, err },
                'message handler failed',
              );
              span.recordException(err);
              span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
              await settle(c, ch, msg, outcome, err);
            } finally {
              span.end();
            }
          }),
      ),
    );
    stopTimer();
    inFlight--;
  }

  /** Move a failed message to <queue>.retry (with TTL) or <queue>.dlq, then ack the original. */
  async function settle(c, ch, msg, outcome, err) {
    const headers = { ...(msg.properties.headers || {}) };
    const target = outcome === 'retry' ? `${c.queue}.retry` : `${c.queue}.dlq`;
    if (outcome === 'retry') headers['x-retry-count'] = Number(headers['x-retry-count'] || 0) + 1;
    else headers['x-last-error'] = String(err?.message || err).slice(0, 500);
    try {
      await rawPublish('', target, msg.content, {
        ...msg.properties,
        headers,
        persistent: true,
        ...(outcome === 'retry' ? { expiration: String(retryDelayMs * headers['x-retry-count']) } : {}),
      });
      ch.ack(msg);
      consumed.inc({ queue: c.queue, outcome });
    } catch (e) {
      // Could not park it: let the broker redeliver later instead of losing it.
      logger.error({ queue: c.queue, err: { message: e.message } }, 'could not move message, requeueing');
      try {
        ch.nack(msg, false, true);
      } catch {
        /* channel gone; broker will redeliver unacked messages */
      }
    }
  }

  return {
    connect,
    publish,
    /**
     * Register a consumer for a queue declared in topology.js (bindings come from there).
     * handler(envelope, meta) must be idempotent; throw to retry.
     */
    consume(queue, handler, opts = {}) {
      if (!QUEUES[queue]) throw new Error(`Unknown queue ${queue}: add it to packages/common/src/topology.js`);
      const c = { queue, bindings: QUEUES[queue], handler, prefetch: opts.prefetch ?? prefetch, ch: null, tag: null };
      consumers.push(c);
      if (conn) setupConsumer(c).catch((err) => logger.error({ err }, 'consumer setup failed'));
    },
    async ready() {
      if (!conn || !pubCh) throw new Error('not connected');
      if (consumers.some((c) => !c.ch)) throw new Error('consumers not started');
      return true;
    },
    get connected() {
      return Boolean(conn && pubCh);
    },
    /** Stop consuming, wait for in-flight handlers (bounded), close channels + connection. */
    async close(timeoutMs = 5000) {
      closing = true;
      await Promise.all(consumers.map((c) => c.ch?.cancel(c.tag).catch(() => {})));
      const deadline = Date.now() + timeoutMs;
      while (inFlight > 0 && Date.now() < deadline) await sleep(50);
      try {
        if (pubCh) await pubCh.waitForConfirms().catch(() => {});
        if (conn) await conn.close();
      } catch {
        /* already closed */
      }
    },
  };
}
