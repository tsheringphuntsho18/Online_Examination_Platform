// Postgres pool + tiny migration runner.
// Migrations: src/db/migrations/*.sql applied once, in filename order, tracked in schema_migrations.
// An advisory lock makes concurrent replicas safe (only one runs migrations at a time).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { retryForever } from './retry.js';

// Return timestamps as ISO strings (UTC) and numerics as JS numbers.
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (v) => (v === null ? null : new Date(v).toISOString()));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => (v === null ? null : Number(v)));

const MIGRATION_LOCK_ID = 727274; // arbitrary constant, same in every service DB

export function createPostgres({ url, max = 5, logger, migrationsDir, isStopped }) {
  const pool = new pg.Pool({
    connectionString: url,
    max,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 3000,
  });
  pool.on('error', (err) => logger.error({ err }, 'postgres idle client error'));

  let migrated = !migrationsDir;

  async function migrate() {
    const dir = migrationsDir instanceof URL ? fileURLToPath(migrationsDir) : migrationsDir;
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    const client = await pool.connect();
    const onError = (err) => logger.warn({ err: { message: err.message } }, 'postgres connection lost during migrations');
    client.on('error', onError); // same reason as in tx(): never let a dropped connection crash the process
    try {
      await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
      await client.query(
        'CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
      );
      const { rows } = await client.query('SELECT version FROM schema_migrations');
      const done = new Set(rows.map((r) => r.version));
      for (const file of files) {
        if (done.has(file)) continue;
        const sql = await fs.readFile(path.join(dir, file), 'utf8');
        await client.query('BEGIN');
        try {
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
          await client.query('COMMIT');
          logger.info({ migration: file }, 'migration applied');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
      client.off('error', onError);
      client.release();
    }
    migrated = true;
  }

  return {
    pool,
    query: (text, params) => pool.query(text, params),
    /** Run fn(client) inside a transaction. */
    async tx(fn) {
      const client = await pool.connect();
      // A checked-out client that loses its connection (Postgres restart/failover) emits 'error'.
      // The pool only handles errors of IDLE clients, so without this listener Node turns it into an
      // uncaughtException and the whole service exits. The failing query still rejects normally.
      const onError = (err) => logger.warn({ err: { message: err.message, code: err.code } }, 'postgres connection lost during transaction');
      client.on('error', onError);
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        // SQL errors carry a 5-character SQLSTATE; anything else (ECONNRESET, ...) means the connection is unusable.
        broken = !(typeof err.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code));
        if (!broken) await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.off('error', onError);
        client.release(broken); // true → destroy the connection instead of returning it to the pool
      }
    },
    /** Connect (with retry) and apply migrations. Resolves once ready. */
    async init() {
      if (!migrationsDir) return;
      await retryForever(migrate, { logger, what: 'postgres migrations', isStopped });
    },
    async ready() {
      if (!migrated) throw new Error('migrations pending');
      await pool.query('SELECT 1');
      return true;
    },
    close: () => pool.end(),
  };
}
