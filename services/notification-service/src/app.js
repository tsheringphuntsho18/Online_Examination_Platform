import { z } from '@exam/common';
import { notificationRoutes } from './routes/notifications.js';
import { createNotificationHandler } from './consumers/events.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) }, // in-app notification list
  amqp: true,
  config: {
    USER_SERVICE_URL: z.string().url(),
  },

  setup(ctx) {
    ctx.app.use('/api/notifications', notificationRoutes(ctx));
    const handler = createNotificationHandler({ ...ctx, users: ctx.http.to(ctx.config.USER_SERVICE_URL) });
    ctx.amqp.consume('notification.events', handler);
  },
};
