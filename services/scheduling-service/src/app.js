import { z } from '@exam/common';
import { scheduleRoutes } from './routes/schedules.js';
import { internalRoutes } from './routes/internal.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true,
  outbox: true, // exam.scheduled
  config: {
    EXAM_MANAGEMENT_SERVICE_URL: z.string().url(),
    COURSE_SERVICE_URL: z.string().url(),
  },

  setup(ctx) {
    const exams = ctx.http.to(ctx.config.EXAM_MANAGEMENT_SERVICE_URL);
    const courses = ctx.http.to(ctx.config.COURSE_SERVICE_URL);
    ctx.app.use('/api/schedules', scheduleRoutes({ ...ctx, exams, courses }));
    ctx.app.use('/internal', internalRoutes({ ...ctx, courses }));
  },
};
