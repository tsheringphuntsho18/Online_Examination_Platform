import { z } from '@exam/common';
import { itemRoutes } from './routes/items.js';
import { createManualRequiredHandler } from './consumers/manual-required.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true,
  outbox: true, // grading.completed (manual part)
  config: {
    USER_SERVICE_URL: z.string().url(),
  },

  setup(ctx) {
    const { app, amqp, db, metrics, http, config } = ctx;
    app.use('/api/manual-grading', itemRoutes({ ...ctx, users: http.to(config.USER_SERVICE_URL) }));
    amqp.consume('manual-grading.requests', createManualRequiredHandler(ctx));

    metrics.gauge({
      name: 'manual_grading_pending_items',
      help: 'Short answers waiting for a teacher',
      async collect() {
        try {
          const { rows } = await db.query('SELECT count(*)::int AS n FROM manual_items WHERE score IS NULL');
          this.set(rows[0].n);
        } catch {
          /* db not ready */
        }
      },
    });
  },
};
