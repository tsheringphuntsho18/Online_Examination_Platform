import { questionRoutes } from './routes/questions.js';
import { internalRoutes } from './routes/internal.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true, // audit events
  config: {},

  setup(ctx) {
    ctx.app.use('/api/questions', questionRoutes(ctx));
    ctx.app.use('/internal', internalRoutes(ctx));
  },
};
