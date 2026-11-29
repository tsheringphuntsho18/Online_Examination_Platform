import { z, env } from '@exam/common';
import { gradingRoutes } from './routes/grading.js';
import { createGradingHandler } from './consumers/submission-finalized.js';

// Queue name is part of the Phase 2 contract (HPA scales on its depth) — do not rename.
export const GRADING_QUEUE = 'grading.queue';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true,
  config: {
    EXAM_MANAGEMENT_SERVICE_URL: z.string().url(),
    GRADING_PREFETCH: env.int(5),
    GRADING_SIMULATED_DELAY_MS: env.int(0), // >0 makes the backlog visible in load tests
  },

  setup(ctx) {
    const { app, amqp, config, http } = ctx;
    app.use('/api/grading', gradingRoutes(ctx));
    const handler = createGradingHandler({ ...ctx, exams: http.to(config.EXAM_MANAGEMENT_SERVICE_URL) });
    amqp.consume(GRADING_QUEUE, handler, { prefetch: config.GRADING_PREFETCH });
  },
};
