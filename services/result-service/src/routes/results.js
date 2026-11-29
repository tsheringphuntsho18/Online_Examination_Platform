// Public routes: /api/results/*
import express from 'express';
import { validate, schemas, requireRole, requireAuth, notFound, forbidden, withSpan } from '@exam/common';

const toResult = (r, extra = {}) => ({
  attemptId: r.attempt_id,
  examId: r.exam_id,
  examTitle: r.exam_title,
  courseId: r.course_id,
  studentId: r.student_id,
  totalScore: r.total_score,
  maxScore: r.max_score,
  percent: r.max_score ? Math.round((r.total_score / r.max_score) * 1000) / 10 : null,
  passed: r.passed,
  passMarkPercent: r.pass_mark_percent,
  status: r.status,
  manualRequired: r.manual_required,
  gradedAt: r.graded_at,
  publishedAt: r.published_at,
  ...extra,
});

const toItem = (i) => ({ questionId: i.question_id, source: i.source, score: i.score, maxMarks: i.max_marks, feedback: i.feedback });

export function resultRoutes({ db, outbox, users, audit, metrics }) {
  const router = express.Router();
  const published = metrics.counter({ name: 'results_published_total', help: 'Results published to students' });

  router.get('/mine', requireRole('student'), async (req, res) => {
    const { rows } = await db.query(
      `SELECT * FROM results WHERE student_id = $1 AND status = 'published' ORDER BY published_at DESC`,
      [req.user.id],
    );
    res.json({ results: rows.map((r) => toResult(r)) });
  });

  router.get('/attempts/:attemptId', requireAuth, validate({ params: schemas.idParam('attemptId') }), async (req, res) => {
    const { rows } = await db.query('SELECT * FROM results WHERE attempt_id = $1', [req.valid.params.attemptId]);
    const r = rows[0];
    const isStudent = req.user.role === 'student';
    // Students only see their own, and only once published (unpublished = "not found" for them).
    if (!r || (isStudent && (r.student_id !== req.user.id || r.status !== 'published'))) throw notFound('Result not available');
    if (req.user.role === 'teacher' && r.teacher_id !== req.user.id) throw forbidden('Not your exam');
    const items = await db.query('SELECT * FROM result_items WHERE attempt_id = $1', [r.attempt_id]);
    res.json({ result: toResult(r, { items: items.rows.map(toItem) }) });
  });

  router.get('/exams/:examId', requireRole('teacher'), validate({ params: schemas.idParam('examId') }), async (req, res) => {
    const params = [req.valid.params.examId];
    let sql = 'SELECT * FROM results WHERE exam_id = $1';
    if (req.user.role !== 'admin') {
      params.push(req.user.id);
      sql += ' AND teacher_id = $2';
    }
    const { rows } = await db.query(`${sql} ORDER BY created_at`, params);
    let names = {};
    if (rows.length) {
      try {
        const { users: list } = await users.post('/internal/users/batch', { ids: rows.map((r) => r.student_id) }, { idempotent: true });
        names = Object.fromEntries(list.map((u) => [u.id, u.fullName]));
      } catch {
        /* cosmetic */
      }
    }
    const counts = { grading: 0, graded: 0, published: 0 };
    for (const r of rows) counts[r.status]++;
    res.json({ results: rows.map((r) => toResult(r, { studentName: names[r.student_id] })), counts });
  });

  // Publish every fully graded result of the exam. Attempts still being graded stay unpublished.
  router.post('/exams/:examId/publish', requireRole('teacher'), validate({ params: schemas.idParam('examId') }), async (req, res) => {
    const examId = req.valid.params.examId;
    const { rows, pending } = await withSpan('result.publish', { 'exam.id': examId }, () =>
      db.tx(async (c) => {
        const params = [examId];
        let owner = '';
        if (req.user.role !== 'admin') {
          params.push(req.user.id);
          owner = ' AND teacher_id = $2';
        }
        const upd = await c.query(
          `UPDATE results SET status = 'published', published_at = now(), updated_at = now()
           WHERE exam_id = $1 AND status = 'graded'${owner} RETURNING *`,
          params,
        );
        const p = await c.query(`SELECT count(*)::int AS n FROM results WHERE exam_id = $1 AND status = 'grading'${owner}`, params);
        if (upd.rows.length) {
          await outbox.add(c, 'result.published', {
            examId,
            examTitle: upd.rows[0].exam_title,
            teacherId: upd.rows[0].teacher_id,
            results: upd.rows.map((r) => ({
              attemptId: r.attempt_id,
              studentId: r.student_id,
              totalScore: r.total_score,
              maxScore: r.max_score,
              passed: r.passed,
            })),
          });
        }
        return { rows: upd.rows, pending: p.rows[0].n };
      }),
    );
    if (rows.length) {
      outbox.kick();
      published.inc(rows.length);
      audit('publish', 'exam_results', examId, { published: rows.length, pending });
    }
    res.json({ published: rows.length, pending });
  });

  return router;
}
