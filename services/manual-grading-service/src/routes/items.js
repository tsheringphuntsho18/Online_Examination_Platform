// Public routes: /api/manual-grading/*  (teacher grading queue)
import express from 'express';
import { z, validate, schemas, requireRole, notFound, forbidden, badRequest, withSpan } from '@exam/common';

const toItem = (r, names = {}) => ({
  id: r.id,
  attemptId: r.attempt_id,
  examId: r.exam_id,
  examTitle: r.exam_title,
  studentId: r.student_id,
  studentName: names[r.student_id]?.fullName,
  questionId: r.question_id,
  questionText: r.question_text,
  modelAnswer: r.model_answer,
  answer: r.answer,
  maxMarks: r.max_marks,
  score: r.score,
  feedback: r.feedback,
  status: r.score === null ? 'pending' : 'graded',
  gradedAt: r.graded_at,
  createdAt: r.created_at,
});

export function itemRoutes({ db, outbox, users, audit, metrics, logger }) {
  const router = express.Router();
  const grades = metrics.counter({ name: 'manual_grades_total', help: 'Short answers graded by teachers' });
  const completed = metrics.counter({ name: 'manual_attempts_completed_total', help: 'Attempts whose manual part is fully graded' });
  router.use(requireRole('teacher'));

  async function names(rows) {
    const ids = [...new Set(rows.map((r) => r.student_id))];
    if (!ids.length) return {};
    try {
      const { users: list } = await users.post('/internal/users/batch', { ids }, { idempotent: true });
      return Object.fromEntries(list.map((u) => [u.id, u]));
    } catch {
      return {}; // names are cosmetic
    }
  }

  const load = async (req, id) => {
    const { rows } = await db.query('SELECT * FROM manual_items WHERE id = $1', [id]);
    if (!rows[0]) throw notFound('Item not found');
    if (req.user.role !== 'admin' && rows[0].teacher_id !== req.user.id) throw forbidden('Not your exam');
    return rows[0];
  };

  router.get(
    '/items',
    validate({ query: z.object({ status: z.enum(['pending', 'graded', 'all']).default('pending'), examId: z.uuid().optional() }) }),
    async (req, res) => {
      const { status, examId } = req.valid.query;
      const where = [];
      const params = [];
      if (req.user.role !== 'admin') {
        params.push(req.user.id);
        where.push(`teacher_id = $${params.length}`);
      }
      if (examId) {
        params.push(examId);
        where.push(`exam_id = $${params.length}`);
      }
      if (status === 'pending') where.push('score IS NULL');
      if (status === 'graded') where.push('score IS NOT NULL');
      const { rows } = await db.query(
        `SELECT * FROM manual_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at LIMIT 500`,
        params,
      );
      const n = await names(rows);
      res.json({ items: rows.map((r) => toItem(r, n)) });
    },
  );

  router.get('/items/:id', validate({ params: schemas.idParam() }), async (req, res) => {
    const row = await load(req, req.valid.params.id);
    res.json({ item: toItem(row, await names([row])) });
  });

  router.post(
    '/items/:id/grade',
    validate({ params: schemas.idParam(), body: z.object({ score: z.number().min(0), feedback: z.string().max(2000).optional() }) }),
    async (req, res) => {
      const item = await load(req, req.valid.params.id);
      const { score, feedback } = req.valid.body;
      if (score > Number(item.max_marks)) throw badRequest(`Score cannot exceed ${item.max_marks}`);

      const result = await withSpan('manual_grading.grade', { 'exam.attempt_id': item.attempt_id }, () =>
        db.tx(async (c) => {
          // Lock all items of the attempt so two teachers finishing at once publish exactly one "complete".
          const all = await c.query('SELECT * FROM manual_items WHERE attempt_id = $1 ORDER BY question_id FOR UPDATE', [
            item.attempt_id,
          ]);
          const upd = await c.query(
            `UPDATE manual_items SET score = $2, feedback = $3, graded_by = $4, graded_at = now() WHERE id = $1 RETURNING *`,
            [item.id, score, feedback ?? null, req.user.id],
          );
          const rows = all.rows.map((r) => (r.id === item.id ? upd.rows[0] : r));
          const complete = rows.every((r) => r.score !== null);
          if (complete) {
            // Every short answer of the attempt is graded → hand the manual part to Result (same transaction).
            // Re-grading sends it again; Result recomputes totals idempotently from per-question rows.
            const r0 = rows[0];
            await outbox.add(c, 'grading.completed', {
              attemptId: r0.attempt_id,
              examId: r0.exam_id,
              examTitle: r0.exam_title,
              courseId: r0.course_id,
              teacherId: r0.teacher_id,
              studentId: r0.student_id,
              source: 'manual',
              items: rows.map((r) => ({ questionId: r.question_id, score: r.score, maxMarks: r.max_marks, feedback: r.feedback })),
            });
          }
          return { updated: upd.rows[0], complete };
        }),
      );
      grades.inc();
      audit('grade', 'answer', item.id, { attemptId: item.attempt_id, questionId: item.question_id, score });

      if (result.complete) {
        outbox.kick();
        completed.inc();
        logger.info({ attempt_id: item.attempt_id }, 'manual grading complete for attempt');
      }
      res.json({ item: toItem(result.updated), attemptComplete: result.complete });
    },
  );

  return router;
}
