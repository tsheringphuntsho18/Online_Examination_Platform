import { z, env } from '@exam/common';
import { submissionRoutes } from './routes/submissions.js';
import { internalRoutes } from './routes/internal.js';
import { createSubmissionService } from './lib/submissions.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  amqp: true, // submission.finalized + audit
  config: {
    EXAM_SESSION_SERVICE_URL: z.string().url(),
    SUBMISSION_GRACE_SECONDS: env.int(5),
    DEADLINE_SWEEP_INTERVAL_MS: env.int(5000),
    OUTBOX_REPUBLISH_AFTER_SECONDS: env.int(15),
  },

  setup(ctx) {
    const { app, config, http, every } = ctx;
    const service = createSubmissionService({ ...ctx, session: http.to(config.EXAM_SESSION_SERVICE_URL) });

    app.use('/api/submissions', submissionRoutes({ ...ctx, service }));
    app.use('/internal', internalRoutes(ctx));

    // Every replica runs these; rows are claimed with FOR UPDATE SKIP LOCKED, so work is never duplicated.
    every('deadline-sweeper', config.DEADLINE_SWEEP_INTERVAL_MS, async () => {
      if (ctx.db && ctx.amqp.connected) await service.finalizeExpired();
    });
    every('outbox', config.DEADLINE_SWEEP_INTERVAL_MS * 2, async () => {
      if (ctx.amqp.connected) await service.republishPending(config.OUTBOX_REPUBLISH_AFTER_SECONDS);
    });
  },
};
