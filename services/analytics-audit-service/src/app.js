import { analyticsRoutes } from './routes/analytics.js';
import { createAnalyticsHandler } from './consumers/events.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true,
  config: {},

  setup(ctx) {
    ctx.app.use('/api/analytics', analyticsRoutes(ctx));
    ctx.amqp.consume('analytics.events', createAnalyticsHandler(ctx), { prefetch: 20 });
  },
};
