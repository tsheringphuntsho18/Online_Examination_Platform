// Consumer for `analytics.events`. Every handler is an upsert keyed by eventId / attemptId → idempotent.
export function createAnalyticsHandler({ db, metrics }) {
  const audits = metrics.counter({ name: 'audit_events_total', help: 'Audit events stored', labelNames: ['source'] });
  const facts = metrics.counter({ name: 'analytics_facts_total', help: 'Analytics facts recorded', labelNames: ['type'] });

  const handlers = {
    async audit(env) {
      const d = env.data;
      const { rowCount } = await db.query(
        `INSERT INTO audit_log (event_id, occurred_at, service, actor_id, actor_role, action, entity, entity_id, metadata, request_id, trace_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11) ON CONFLICT (event_id) DO NOTHING`,
        [
          env.eventId,
          env.occurredAt,
          env.source,
          d.actorId,
          d.actorRole,
          d.action,
          d.entity,
          d.entityId == null ? null : String(d.entityId),
          JSON.stringify(d.metadata ?? {}),
          d.requestId,
          d.traceId,
        ],
      );
      if (rowCount) audits.inc({ source: env.source });
    },

    async 'submission.finalized'({ data: d }) {
      await db.query(
        `INSERT INTO submission_facts (attempt_id, exam_id, student_id, submitted_at, reason)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (attempt_id) DO NOTHING`,
        [d.attemptId, d.examId, d.studentId, d.submittedAt, d.reason],
      );
      facts.inc({ type: 'submission' });
    },

    async 'result.compiled'({ data: d }) {
      await db.tx(async (c) => {
        await c.query(
          `INSERT INTO result_facts (attempt_id, exam_id, exam_title, teacher_id, student_id, score, max_score, passed)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (attempt_id) DO UPDATE SET score = EXCLUDED.score, max_score = EXCLUDED.max_score, passed = EXCLUDED.passed`,
          [d.attemptId, d.examId, d.examTitle, d.teacherId, d.studentId, d.totalScore, d.maxScore, d.passed],
        );
        await c.query(
          `INSERT INTO question_facts (attempt_id, question_id, exam_id, score, max_marks)
           SELECT $1, q, $2, s, m FROM unnest($3::uuid[], $4::numeric[], $5::numeric[]) AS x(q, s, m)
           ON CONFLICT (attempt_id, question_id) DO UPDATE SET score = EXCLUDED.score, max_marks = EXCLUDED.max_marks`,
          [d.attemptId, d.examId, d.items.map((i) => i.questionId), d.items.map((i) => i.score), d.items.map((i) => i.maxMarks)],
        );
      });
      facts.inc({ type: 'result' });
    },

    async 'result.published'({ data: d }) {
      await db.query('UPDATE result_facts SET published_at = coalesce(published_at, now()) WHERE attempt_id = ANY($1::uuid[])', [
        d.results.map((r) => r.attemptId),
      ]);
      facts.inc({ type: 'publication' });
    },

    async 'proctoring.flagged'({ data: d }) {
      await db.query(
        `INSERT INTO flag_facts (attempt_id, exam_id, student_id, flag_count) VALUES ($1, $2, $3, $4)
         ON CONFLICT (attempt_id) DO UPDATE SET flag_count = GREATEST(flag_facts.flag_count, EXCLUDED.flag_count)`,
        [d.attemptId, d.examId, d.studentId, d.flagCount],
      );
      facts.inc({ type: 'flag' });
    },
  };

  return async function handle(envelope, { routingKey }) {
    const h = routingKey.startsWith('audit.') ? handlers.audit : handlers[routingKey];
    if (h) await h(envelope);
  };
}
