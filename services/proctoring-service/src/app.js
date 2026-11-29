import { z, env } from '@exam/common';
import { proctoringRoutes } from './routes/proctoring.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true,
  outbox: true, // proctoring.flagged
  config: {
    EXAM_SESSION_SERVICE_URL: z.string().url(),
    USER_SERVICE_URL: z.string().url(),
    PROCTORING_FLAG_THRESHOLD: env.int(3),
  },

  setup(ctx) {
    ctx.app.use(
      '/api/proctoring',
      proctoringRoutes({
        ...ctx,
        session: ctx.http.to(ctx.config.EXAM_SESSION_SERVICE_URL),
        users: ctx.http.to(ctx.config.USER_SERVICE_URL),
      }),
    );
  },
};
