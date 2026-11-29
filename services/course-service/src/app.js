import { z } from '@exam/common';
import { courseRoutes } from './routes/courses.js';
import { internalRoutes } from './routes/internal.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true, // audit events
  config: {
    USER_SERVICE_URL: z.string().url(),
  },

  setup(ctx) {
    const users = ctx.http.to(ctx.config.USER_SERVICE_URL);
    ctx.app.use('/api/courses', courseRoutes({ ...ctx, users }));
    ctx.app.use('/internal', internalRoutes(ctx));
  },
};
