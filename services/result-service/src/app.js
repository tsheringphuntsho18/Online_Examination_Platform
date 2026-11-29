import { z } from '@exam/common';
import { resultRoutes } from './routes/results.js';
import { createGradingCompletedHandler } from './consumers/grading-completed.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true,
  outbox: true, // result.published
  config: {
    USER_SERVICE_URL: z.string().url(),
  },

  setup(ctx) {
    ctx.app.use('/api/results', resultRoutes({ ...ctx, users: ctx.http.to(ctx.config.USER_SERVICE_URL) }));
    // Concurrent events for the same attempt are serialized by the row lock (SELECT ... FOR UPDATE).
    ctx.amqp.consume('result.grading', createGradingCompletedHandler(ctx), { prefetch: 5 });
  },
};
