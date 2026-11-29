// Consumer for `grading.queue` (submission.finalized).
// Idempotent: graded_attempts.attempt_id is the key. A redelivery after a crash between
// "grades stored" and "events published" re-publishes the events instead of grading twice.
import { withSpan, sleep } from '@exam/common';
import { gradeAttempt } from '../lib/grade.js';

export function createGradingHandler({ db, amqp, exams, logger, metrics, config }) {
  const duration = metrics.histogram({
    name: 'grading_duration_seconds',
    help: 'Time to grade one submission',
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  });
  const graded = metrics.counter({ name: 'submissions_graded_total', help: 'Submissions graded', labelNames: ['result'] });
  const manualRouted = metrics.counter({ name: 'manual_grading_items_routed_total', help: 'Short answers sent to manual grading' });

  async function publishEvents(row, items) {
    const base = {
      attemptId: row.attempt_id,
      examId: row.exam_id,
      examTitle: row.exam_title,
      courseId: row.course_id,
      teacherId: row.teacher_id,
      studentId: row.student_id,
    };
    const manual = items.filter((i) => i.score === null);
    if (manual.length) {
      await amqp.publish(
        'grading.manual_required',
        {
          ...base,
          items: manual.map((i) => ({
            questionId: i.question_id,
            text: i.text,
            modelAnswer: i.model_answer ?? null,
            answer: i.answer,
            maxMarks: i.max_marks,
          })),
        },
        { eventId: `manual-required-${row.attempt_id}` },
      );
    }
    await amqp.publish(
      'grading.completed',
      {
        ...base,
        source: 'auto',
        passMarkPercent: row.pass_mark_percent,
        maxScore: row.max_score,
        manualRequired: manual.length,
        items: items.filter((i) => i.score !== null).map((i) => ({ questionId: i.question_id, score: i.score, maxMarks: i.max_marks })),
      },
      { eventId: `grading-completed-auto-${row.attempt_id}` },
    );
    await db.query('UPDATE graded_attempts SET events_published_at = now() WHERE attempt_id = $1', [row.attempt_id]);
  }

  return async function handle(envelope) {
    const sub = envelope.data;
    const end = duration.startTimer();
    try {
      await withSpan('grading.grade', { 'exam.attempt_id': sub.attemptId, 'exam.id': sub.examId }, async (span) => {
        const existing = await db.query('SELECT * FROM graded_attempts WHERE attempt_id = $1', [sub.attemptId]);
        if (existing.rows[0]) {
          if (existing.rows[0].events_published_at) {
            span.setAttribute('grading.duplicate', true);
            logger.info({ attempt_id: sub.attemptId }, 'already graded, duplicate delivery ignored');
            return;
          }
          // Graded but events not confirmed → recover by re-publishing (needs question texts again).
        }

        const key = await exams.get(`/internal/exams/${sub.examId}/answer-key`);
        if (config.GRADING_SIMULATED_DELAY_MS > 0) await sleep(config.GRADING_SIMULATED_DELAY_MS); // load-test knob
        const result = gradeAttempt(key.questions, sub.answers || []);
        const exam = key.exam;

        const row = {
          attempt_id: sub.attemptId,
          exam_id: exam.id,
          exam_title: exam.title,
          course_id: exam.courseId,
          teacher_id: exam.createdBy,
          student_id: sub.studentId,
          max_score: result.maxScore,
          pass_mark_percent: exam.passMarkPercent,
        };

        if (!existing.rows[0]) {
          const inserted = await db.tx(async (c) => {
            const r = await c.query(
              `INSERT INTO graded_attempts (attempt_id, exam_id, exam_title, course_id, teacher_id, student_id,
                                            auto_score, auto_max, max_score, pass_mark_percent, manual_pending)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (attempt_id) DO NOTHING RETURNING attempt_id`,
              [
                row.attempt_id,
                row.exam_id,
                row.exam_title,
                row.course_id,
                row.teacher_id,
                row.student_id,
                result.autoScore,
                result.autoMax,
                result.maxScore,
                row.pass_mark_percent,
                result.manual.length,
              ],
            );
            if (!r.rows[0]) return false; // another replica won the race
            await c.query(
              `INSERT INTO graded_answers (attempt_id, question_id, type, answer, correct, score, max_marks)
               SELECT $1, * FROM unnest($2::uuid[], $3::text[], $4::jsonb[], $5::boolean[], $6::numeric[], $7::numeric[])`,
              [
                row.attempt_id,
                result.items.map((i) => i.questionId),
                result.items.map((i) => i.type),
                result.items.map((i) => JSON.stringify(i.answer)),
                result.items.map((i) => i.correct),
                result.items.map((i) => i.score),
                result.items.map((i) => i.maxMarks),
              ],
            );
            return true;
          });
          if (!inserted) return;
          manualRouted.inc(result.manual.length);
          span.setAttributes({ 'grading.auto_score': result.autoScore, 'grading.manual_items': result.manual.length });
          logger.info(
            { attempt_id: sub.attemptId, auto_score: result.autoScore, auto_max: result.autoMax, manual: result.manual.length },
            'submission auto-graded',
          );
        }

        // Event items (score null = manual). Built from the answer key so texts/model answers are available.
        const items = result.items.map((i) => ({
          question_id: i.questionId,
          text: i.q.text,
          model_answer: i.q.correctAnswer ?? null,
          answer: i.answer,
          score: i.score,
          max_marks: i.maxMarks,
        }));
        await publishEvents(row, items);
      });
      graded.inc({ result: 'ok' });
    } catch (err) {
      graded.inc({ result: 'error' });
      throw err; // → retry queue / DLQ
    } finally {
      end();
    }
  };
}
