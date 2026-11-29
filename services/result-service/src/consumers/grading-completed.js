// Consumer for `result.grading` (grading.completed from auto- and manual-grading).
// Idempotent: per-question rows are upserted and totals are recomputed from them, so a redelivered
// or re-graded event never double-counts. Fires result.compiled once an attempt becomes fully graded.
import { withSpan } from '@exam/common';

export function createGradingCompletedHandler({ db, amqp, logger, metrics }) {
  const compiled = metrics.counter({ name: 'results_compiled_total', help: 'Attempts that became fully graded' });

  return async function handle({ data }) {
    const outcome = await withSpan('result.compile', { 'exam.attempt_id': data.attemptId, 'grading.source': data.source }, () =>
      db.tx(async (c) => {
        await c.query(
          `INSERT INTO results (attempt_id, exam_id, exam_title, course_id, teacher_id, student_id)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (attempt_id) DO NOTHING`,
          [data.attemptId, data.examId, data.examTitle, data.courseId, data.teacherId, data.studentId],
        );
        const { rows } = await c.query('SELECT * FROM results WHERE attempt_id = $1 FOR UPDATE', [data.attemptId]);
        const current = rows[0];
        if (current.status === 'published') {
          logger.warn({ attempt_id: data.attemptId, source: data.source }, 'grading update after publication ignored');
          return { changed: false };
        }
        if (data.source === 'auto') {
          await c.query(
            `UPDATE results SET auto_received = true, manual_required = $2, max_score = $3, pass_mark_percent = $4
             WHERE attempt_id = $1`,
            [data.attemptId, data.manualRequired, data.maxScore, data.passMarkPercent],
          );
        }
        if (data.items.length) {
          await c.query(
            `INSERT INTO result_items (attempt_id, question_id, source, score, max_marks, feedback)
             SELECT $1, q, $2, s, m, f FROM unnest($3::uuid[], $4::numeric[], $5::numeric[], $6::text[]) AS x(q, s, m, f)
             ON CONFLICT (attempt_id, question_id) DO UPDATE
               SET score = EXCLUDED.score, max_marks = EXCLUDED.max_marks, feedback = EXCLUDED.feedback, source = EXCLUDED.source`,
            [
              data.attemptId,
              data.source,
              data.items.map((i) => i.questionId),
              data.items.map((i) => i.score),
              data.items.map((i) => i.maxMarks),
              data.items.map((i) => i.feedback ?? null),
            ],
          );
        }
        // Recompute from rows (source of truth).
        const { rows: upd } = await c.query(
          `WITH agg AS (
             SELECT coalesce(sum(score), 0) AS total, count(*) FILTER (WHERE source = 'manual') AS manual_done
             FROM result_items WHERE attempt_id = $1)
           UPDATE results r SET
             total_score = agg.total,
             status = CASE WHEN r.auto_received AND agg.manual_done >= r.manual_required THEN 'graded' ELSE 'grading' END,
             passed = CASE WHEN r.max_score > 0 THEN agg.total * 100 / r.max_score >= r.pass_mark_percent END,
             graded_at = CASE WHEN r.auto_received AND agg.manual_done >= r.manual_required THEN coalesce(r.graded_at, now()) END,
             updated_at = now()
           FROM agg WHERE r.attempt_id = $1 RETURNING r.*`,
          [data.attemptId],
        );
        const items = await c.query('SELECT * FROM result_items WHERE attempt_id = $1', [data.attemptId]);
        return { changed: true, before: current.status, after: upd[0], items: items.rows };
      }),
    );

    if (outcome.changed && outcome.after.status === 'graded') {
      const r = outcome.after;
      if (outcome.before !== 'graded') compiled.inc();
      await amqp.publish(
        'result.compiled',
        {
          attemptId: r.attempt_id,
          examId: r.exam_id,
          examTitle: r.exam_title,
          courseId: r.course_id,
          teacherId: r.teacher_id,
          studentId: r.student_id,
          totalScore: r.total_score,
          maxScore: r.max_score,
          passed: r.passed,
          items: outcome.items.map((i) => ({ questionId: i.question_id, score: i.score, maxMarks: i.max_marks, source: i.source })),
        },
        { eventId: `result-compiled-${r.attempt_id}-${Date.parse(r.updated_at)}` },
      );
      logger.info({ attempt_id: r.attempt_id, total: r.total_score, max: r.max_score }, 'result compiled');
    }
  };
}
