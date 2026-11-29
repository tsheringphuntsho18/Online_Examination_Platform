import { z, env } from '@exam/common';
import { sessionRoutes } from './routes/sessions.js';
import { internalRoutes } from './routes/internal.js';
import { createAttemptStore } from './lib/attempts.js';

export default {
  redis: true, // all live exam state
  amqp: true, // audit events
  config: {
    SCHEDULING_SERVICE_URL: z.string().url(),
    EXAM_MANAGEMENT_SERVICE_URL: z.string().url(),
    ANSWER_SUBMISSION_SERVICE_URL: z.string().url(),
    SESSION_RETENTION_HOURS: env.int(72),
  },

  setup(ctx) {
    const { app, config, http, redis, metrics, every } = ctx;
    const store = createAttemptStore({ redis: redis.client, retentionSeconds: config.SESSION_RETENTION_HOURS * 3600 });

    // Derived from Redis, so it is correct no matter how many replicas run
    // (each replica reports the same global value → aggregate with max(), not sum()).
    metrics.gauge({
      name: 'exam_active_sessions',
      help: 'Exam attempts currently in progress (global, from Redis)',
      async collect() {
        try {
          this.set(await store.countActive());
        } catch {
          /* Redis down: keep last value */
        }
      },
    });

    app.use(
      '/api/sessions',
      sessionRoutes({
        ...ctx,
        store,
        scheduling: http.to(config.SCHEDULING_SERVICE_URL),
        exams: http.to(config.EXAM_MANAGEMENT_SERVICE_URL),
        submissions: http.to(config.ANSWER_SUBMISSION_SERVICE_URL),
      }),
    );
    app.use('/internal', internalRoutes({ store }));

    // Housekeeping only: expired members stop counting as active immediately (ZCOUNT from now);
    // this just keeps the sorted set small. Finalizing expired attempts is done by Answer Submission.
    every('prune-active', 60_000, () => store.pruneActive(24 * 3600 * 1000));
  },
};
