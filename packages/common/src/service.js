// runService(definition): the shared bootstrap every service uses.
//
// definition = {
//   config:    { MY_VAR: z.string(), ... }   extra env vars (zod shape)
//   requires:  ['DATABASE_URL', ...]         base env vars this service needs
//   postgres:  { migrations: URL }           optional; enables db + migrations + readiness check
//   redis:     true                          optional
//   amqp:      true                          optional
//   jsonBody:  false                         skip express.json() (the gateway streams bodies)
//   outbox:    true                          transactional outbox for events (needs postgres + amqp)
//   setup(ctx)                               mount routes on ctx.app, register consumers, background jobs
//   onShutdown(ctx)                          optional extra cleanup
// }
//
// ctx = { config, logger, metrics, health, http, db, redis, amqp, audit, app, every, isStopped, outbox }
import { randomUUID } from 'node:crypto';
import express from 'express';
import { trace } from '@opentelemetry/api';
import { shutdownTracing } from './tracing.js';
import { loadConfig } from './config.js';
import { createLogger, httpLogger } from './logger.js';
import { createMetrics } from './metrics.js';
import { createHealth } from './health.js';
import { createPostgres } from './postgres.js';
import { createRedis } from './redis.js';
import { createAmqp } from './amqp.js';
import { createHttpClient } from './http-client.js';
import { createAudit } from './audit.js';
import { runWithContext } from './context.js';
import { userFromHeaders } from './auth.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { sleep, retryForever } from './retry.js';
import { createOutbox } from './outbox.js';
import { env } from './config.js';

export async function runService(def) {
  const requires = [...(def.requires || [])];
  if (def.postgres) requires.push('DATABASE_URL');
  if (def.redis) requires.push('REDIS_URL');
  if (def.amqp) requires.push('AMQP_URL');
  const config = loadConfig({ ...(def.config || {}), SHUTDOWN_DELAY_MS: env.int(0) }, requires);

  const service = config.SERVICE_NAME;
  const logger = createLogger({ service, level: config.LOG_LEVEL });
  const metrics = createMetrics({ service });
  const health = createHealth();
  const http = createHttpClient({ timeoutMs: config.HTTP_CLIENT_TIMEOUT_MS, retries: config.HTTP_CLIENT_RETRIES, logger });

  let stopping = false;
  const isStopped = () => stopping;

  const db = def.postgres
    ? createPostgres({
        url: config.DATABASE_URL,
        max: config.PG_POOL_MAX,
        logger,
        migrationsDir: def.postgres.migrations,
        isStopped,
      })
    : null;
  const redis = def.redis ? createRedis({ url: config.REDIS_URL, logger }) : null;
  const amqp = def.amqp
    ? createAmqp({
        url: config.AMQP_URL,
        exchange: config.AMQP_EXCHANGE,
        service,
        logger,
        metrics,
        prefetch: config.AMQP_PREFETCH,
        maxRetries: config.AMQP_MAX_RETRIES,
        retryDelayMs: config.AMQP_RETRY_DELAY_MS,
      })
    : null;
  const audit = createAudit({ amqp, service, logger });

  if (db) health.register('postgres', () => db.ready());
  if (redis) health.register('redis', () => redis.ready());
  if (amqp) health.register('rabbitmq', () => amqp.ready());

  // ---- background jobs (stateless: every replica runs them; jobs must claim work atomically) ----
  const jobs = [];
  function every(name, intervalMs, fn) {
    const job = { name, timer: null, running: null };
    const tick = async () => {
      if (stopping) return;
      job.running = runWithContext({ requestId: `job-${name}-${randomUUID().slice(0, 8)}` }, async () => {
        try {
          await fn();
        } catch (err) {
          logger.error({ job: name, err }, 'background job failed');
        }
      });
      await job.running;
      job.running = null;
      if (!stopping) job.timer = setTimeout(tick, intervalMs);
    };
    job.timer = setTimeout(tick, Math.round(intervalMs * Math.random())); // spread replicas
    jobs.push(job);
  }

  // ---- express app ----
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal');
  app.use((req, res, next) => {
    userFromHeaders(req, res, () => {});
    const requestId = req.get('x-request-id') || randomUUID();
    res.set('x-request-id', requestId);
    const span = trace.getActiveSpan();
    span?.setAttribute('request.id', requestId);
    if (req.user) span?.setAttributes({ 'enduser.id': req.user.id, 'enduser.role': req.user.role });
    runWithContext({ requestId, userId: req.user?.id, userRole: req.user?.role }, next);
  });
  app.use(httpLogger(logger));
  app.use(metrics.middleware);
  app.get('/healthz', health.liveness);
  app.get('/readyz', health.readiness);
  app.get('/metrics', metrics.handler);
  if (def.jsonBody !== false) app.use(express.json({ limit: '256kb' }));

  // Transactional outbox (opt-in): ctx.outbox.add(client, routingKey, data) inside a db.tx, then ctx.outbox.kick().
  const outbox = def.outbox ? createOutbox({ db, amqp, logger, metrics }) : null;
  if (outbox) every('outbox-relay', 1000, () => outbox.tick());

  const ctx = { config, logger, metrics, health, http, db, redis, amqp, audit, app, every, isStopped, outbox };
  await def.setup?.(ctx);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));

  // ---- start: listen first (liveness works immediately), then connect dependencies in background ----
  const server = app.listen(config.PORT, () => logger.info({ port: config.PORT }, `${service} listening`));
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  db?.init()
    .then(() => outbox && retryForever(() => outbox.init(), { logger, what: 'outbox init', isStopped }))
    .then(() => logger.info('postgres ready'))
    .catch((err) => logger.error({ err }, 'postgres init failed'));
  amqp?.connect();

  // ---- graceful shutdown ----
  async function shutdown(signal, code = 0) {
    if (stopping) return;
    stopping = true;
    health.markShuttingDown();
    logger.info({ signal }, 'shutting down');
    const hard = setTimeout(() => {
      logger.error('shutdown timed out, forcing exit');
      process.exit(1);
    }, config.SHUTDOWN_TIMEOUT_MS);
    hard.unref();
    try {
      for (const j of jobs) clearTimeout(j.timer);
      // Give load balancers / k8s endpoints time to observe NotReady before refusing connections.
      if (config.SHUTDOWN_DELAY_MS > 0) await sleep(config.SHUTDOWN_DELAY_MS);
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      });
      await Promise.all(jobs.map((j) => j.running).filter(Boolean));
      await amqp?.close(3000);
      await def.onShutdown?.(ctx);
      await db?.close();
      await redis?.close();
      logger.info('shutdown complete');
      await shutdownTracing();
    } catch (err) {
      logger.error({ err }, 'error during shutdown');
      code = 1;
    }
    process.exit(code);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled promise rejection'));
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'uncaught exception');
    shutdown('uncaughtException', 1);
  });

  return ctx;
}
