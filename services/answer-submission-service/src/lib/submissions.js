// Core write paths. All deadline checks use the database clock (now()), never the client's.
import { notFound, forbidden, badRequest, AppError, withSpan } from '@exam/common';

export const toSubmission = (r) => ({
  attemptId: r.attempt_id,
  examId: r.exam_id,
  scheduleId: r.schedule_id,
  studentId: r.student_id,
  deadline: r.deadline,
  status: r.status,
  submittedAt: r.submitted_at,
  submitReason: r.submit_reason,
});

export const toAnswer = (r) => ({ questionId: r.question_id, answer: r.answer, savedAt: r.saved_at });

export function createSubmissionService({ db, amqp, session, logger, config, metrics }) {
  const grace = config.SUBMISSION_GRACE_SECONDS;
  const saves = metrics.counter({ name: 'answer_saves_total', help: 'Answer saves', labelNames: ['type'] });
  // Export the series at 0 from boot: the answer-submission HPA reads rate(answer_saves_total) through the
  // Prometheus Adapter, which has no metric at all (HPA "FailedGetPodsMetric") until a series exists.
  for (const type of ['autosave', 'final']) saves.inc({ type }, 0);
  const rejected = metrics.counter({ name: 'answer_saves_rejected_total', help: 'Rejected saves/submits', labelNames: ['reason'] });
  const duration = metrics.histogram({
    name: 'answer_save_duration_seconds',
    help: 'Time to persist an autosave or final submit',
    labelNames: ['type'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  });
  const finalized = metrics.counter({ name: 'submissions_finalized_total', help: 'Finalized submissions', labelNames: ['reason'] });

  const refuse = (status, code, message) => {
    rejected.inc({ reason: code.toLowerCase() });
    return new AppError(status, code, message);
  };

  /**
   * Autosave one or more answers. The submission row is locked FOR SHARE, so a concurrent finalize
   * (FOR UPDATE) either sees these answers or this save sees status='submitted' and is rejected.
   */
  async function saveAnswers(attemptId, studentId, answers, type = 'autosave') {
    const end = duration.startTimer({ type });
    try {
      const savedAt = await db.tx(async (c) => {
        const { rows } = await c.query(
          `SELECT *, now() <= deadline + make_interval(secs => $2) AS open FROM submissions WHERE attempt_id = $1 FOR SHARE`,
          [attemptId, grace],
        );
        const sub = rows[0];
        if (!sub) throw notFound('Attempt not found');
        if (sub.student_id !== studentId) throw forbidden('Not your attempt');
        if (sub.status === 'submitted') throw refuse(409, 'ALREADY_SUBMITTED', 'This exam has already been submitted');
        if (!sub.open) throw refuse(409, 'DEADLINE_PASSED', 'Time is up: answers can no longer be changed');
        const allowed = new Set(sub.question_ids);
        const bad = answers.filter((a) => !allowed.has(a.questionId)).map((a) => a.questionId);
        if (bad.length) throw badRequest('Question is not part of this attempt', { questionIds: bad });
        const r = await c.query(
          `INSERT INTO answers (attempt_id, question_id, answer, saved_at)
           SELECT $1, q, a, now() FROM unnest($2::uuid[], $3::jsonb[]) AS t(q, a)
           ON CONFLICT (attempt_id, question_id) DO UPDATE SET answer = EXCLUDED.answer, saved_at = EXCLUDED.saved_at
           RETURNING saved_at`,
          [attemptId, answers.map((a) => a.questionId), answers.map((a) => JSON.stringify(a.answer ?? null))],
        );
        return r.rows[0]?.saved_at;
      });
      saves.inc({ type }, answers.length);
      return savedAt;
    } finally {
      end();
    }
  }

  async function loadAnswers(client, attemptId) {
    const { rows } = await client.query('SELECT * FROM answers WHERE attempt_id = $1', [attemptId]);
    return rows;
  }

  /** Publish submission.finalized; mark the outbox row on broker confirm. Safe to call repeatedly. */
  async function publishFinalized(sub, answerRows, client = db) {
    await amqp.publish(
      'submission.finalized',
      {
        attemptId: sub.attempt_id,
        examId: sub.exam_id,
        scheduleId: sub.schedule_id,
        studentId: sub.student_id,
        reason: sub.submit_reason,
        submittedAt: sub.submitted_at,
        answers: answerRows.map((a) => ({ questionId: a.question_id, answer: a.answer })),
      },
      { eventId: `submission-finalized-${sub.attempt_id}` }, // stable id → consumers can dedupe
    );
    // Use the caller's transaction client when it holds the row lock (outbox), else the pool.
    await client.query('UPDATE submissions SET event_published_at = now() WHERE attempt_id = $1', [sub.attempt_id]);
  }

  async function afterFinalize(sub, answerRows) {
    try {
      await publishFinalized(sub, answerRows);
    } catch (err) {
      // The outbox sweeper retries; the student's submission is already safe in Postgres.
      logger.warn({ attempt_id: sub.attempt_id, err: { message: err.message } }, 'submission.finalized publish deferred');
    }
    try {
      await session.post(`/internal/attempts/${sub.attempt_id}/complete`, { reason: sub.submit_reason }, { idempotent: true });
    } catch (err) {
      logger.warn({ attempt_id: sub.attempt_id, err: { message: err.message } }, 'could not mark session complete');
    }
  }

  /** Student-initiated final submit. Idempotent. A submit after the deadline still finalizes saved answers. */
  async function submit(attemptId, studentId) {
    const end = duration.startTimer({ type: 'final' });
    try {
      return await withSpan('submission.finalize', { 'exam.attempt_id': attemptId }, async () => {
        const result = await db.tx(async (c) => {
          const { rows } = await c.query(
            `SELECT *, now() <= deadline + make_interval(secs => $2) AS open FROM submissions WHERE attempt_id = $1 FOR UPDATE`,
            [attemptId, grace],
          );
          const sub = rows[0];
          if (!sub) throw notFound('Attempt not found');
          if (sub.student_id !== studentId) throw forbidden('Not your attempt');
          if (sub.status === 'submitted') return { sub, already: true };
          const reason = sub.open ? 'student' : 'deadline';
          const upd = await c.query(
            `UPDATE submissions SET status = 'submitted', submitted_at = now(), submit_reason = $2
             WHERE attempt_id = $1 RETURNING *`,
            [attemptId, reason],
          );
          return { sub: upd.rows[0], answers: await loadAnswers(c, attemptId), already: false };
        });
        if (!result.already) {
          saves.inc({ type: 'final' });
          finalized.inc({ reason: result.sub.submit_reason });
          await afterFinalize(result.sub, result.answers);
        }
        return result;
      });
    } finally {
      end();
    }
  }

  /** Deadline sweeper: claim expired attempts atomically (SKIP LOCKED → safe on every replica). */
  async function finalizeExpired(limit = 50) {
    const claimed = await db.tx(async (c) => {
      const { rows } = await c.query(
        `UPDATE submissions SET status = 'submitted', submitted_at = now(), submit_reason = 'deadline'
         WHERE attempt_id IN (
           SELECT attempt_id FROM submissions
           WHERE status = 'in_progress' AND deadline + make_interval(secs => $1) < now()
           ORDER BY deadline LIMIT $2 FOR UPDATE SKIP LOCKED)
         RETURNING *`,
        [grace, limit],
      );
      return Promise.all(rows.map(async (sub) => ({ sub, answers: await loadAnswers(c, sub.attempt_id) })));
    });
    for (const { sub, answers } of claimed) {
      await withSpan('submission.auto_finalize', { 'exam.attempt_id': sub.attempt_id }, async () => {
        finalized.inc({ reason: 'deadline' });
        saves.inc({ type: 'final' });
        logger.info({ attempt_id: sub.attempt_id }, 'deadline passed: attempt auto-submitted');
        await afterFinalize(sub, answers);
      });
    }
    return claimed.length;
  }

  /** Outbox: re-publish finalized submissions whose event was never confirmed. */
  async function republishPending(olderThanSeconds, limit = 20) {
    return db.tx(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM submissions WHERE status = 'submitted' AND event_published_at IS NULL
           AND submitted_at < now() - make_interval(secs => $1)
         ORDER BY submitted_at LIMIT $2 FOR UPDATE SKIP LOCKED`,
        [olderThanSeconds, limit],
      );
      for (const sub of rows) {
        await withSpan('submission.republish', { 'exam.attempt_id': sub.attempt_id }, async () => {
          await publishFinalized(sub, await loadAnswers(c, sub.attempt_id), c);
          logger.info({ attempt_id: sub.attempt_id }, 'outbox: submission.finalized republished');
        });
      }
      return rows.length;
    });
  }

  return { saveAnswers, submit, finalizeExpired, republishPending, loadAnswers };
}
