// Transactional outbox: write the event in the SAME database transaction as the state change, publish it later.
// An event therefore can't be lost when RabbitMQ is briefly down (or the process dies right after COMMIT).
// The W3C trace context and request id are stored with the row, so the relayed publish continues the original trace.
// Every replica runs the relay; rows are claimed with FOR UPDATE SKIP LOCKED. Delivery is at-least-once with a
// stable eventId, so consumers dedupe.
import { randomUUID } from 'node:crypto';
import { context, propagation, ROOT_CONTEXT } from '@opentelemetry/api';
import { getContext, runWithContext } from './context.js';

const DDL = `
CREATE TABLE IF NOT EXISTS outbox (
  id           bigserial PRIMARY KEY,
  event_id     text NOT NULL UNIQUE,
  routing_key  text NOT NULL,
  data         jsonb NOT NULL,
  headers      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending_idx ON outbox (id) WHERE published_at IS NULL;`;

export function createOutbox({ db, amqp, logger, metrics }) {
  let ready = false;
  const pending = metrics.gauge({ name: 'outbox_pending_events', help: 'Events waiting in the outbox' });
  const relayed = metrics.counter({ name: 'outbox_relayed_total', help: 'Events relayed from the outbox' });

  async function relay(limit = 50) {
    if (!ready || !amqp.connected) return 0;
    const n = await db.tx(async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED',
        [limit],
      );
      for (const r of rows) {
        const parent = propagation.extract(ROOT_CONTEXT, r.headers);
        await context.with(parent, () =>
          runWithContext({ requestId: r.headers['x-request-id'] }, () =>
            amqp.publish(r.routing_key, r.data, { eventId: r.event_id }),
          ),
        );
        await c.query('UPDATE outbox SET published_at = now() WHERE id = $1', [r.id]);
      }
      return rows.length;
    });
    if (n) relayed.inc(n);
    return n;
  }

  return {
    async init() {
      await db.query(DDL);
      ready = true;
    },

    /** Queue an event inside the caller's transaction (`client`), or on its own when client is omitted. */
    async add(client, routingKey, data, { eventId = randomUUID() } = {}) {
      const headers = {};
      propagation.inject(context.active(), headers);
      const { requestId } = getContext();
      if (requestId) headers['x-request-id'] = requestId;
      await (client || db).query(
        `INSERT INTO outbox (event_id, routing_key, data, headers) VALUES ($1, $2, $3::jsonb, $4::jsonb)
         ON CONFLICT (event_id) DO NOTHING`,
        [eventId, routingKey, JSON.stringify(data), JSON.stringify(headers)],
      );
    },

    /** Publish now (call after COMMIT for low latency); failures are left to the periodic relay. */
    kick() {
      return relay().catch((err) => logger.warn({ err: { message: err.message } }, 'outbox relay deferred'));
    },

    /** Periodic job: relay + housekeeping. */
    async tick() {
      if (!ready) return;
      await relay();
      const { rows } = await db.query(
        `WITH d AS (DELETE FROM outbox WHERE published_at < now() - interval '1 day')
         SELECT count(*)::int AS n FROM outbox WHERE published_at IS NULL`,
      );
      pending.set(rows[0].n);
    },
  };
}
