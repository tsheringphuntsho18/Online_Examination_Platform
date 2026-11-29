import { z } from '@exam/common';
import { examRoutes } from './routes/exams.js';
import { internalRoutes } from './routes/internal.js';
import { createExamStore } from './lib/exams.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true, // audit events
  config: {
    COURSE_SERVICE_URL: z.string().url(),
    QUESTION_BANK_SERVICE_URL: z.string().url(),
  },

  setup(ctx) {
    const store = createExamStore({
      db: ctx.db,
      courses: ctx.http.to(ctx.config.COURSE_SERVICE_URL),
      questionBank: ctx.http.to(ctx.config.QUESTION_BANK_SERVICE_URL),
    });
    ctx.app.use('/api/exams', examRoutes({ ...ctx, store }));
    ctx.app.use('/internal', internalRoutes({ ...ctx, store }));
  },
};
