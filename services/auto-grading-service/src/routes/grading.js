// Public routes: /api/grading/*
import express from 'express';
import { validate, schemas, requireRole, notFound, forbidden } from '@exam/common';

export function gradingRoutes({ db }) {
  const router = express.Router();

  router.get('/attempts/:attemptId', requireRole('teacher'), validate({ params: schemas.idParam('attemptId') }), async (req, res) => {
    const { rows } = await db.query('SELECT * FROM graded_attempts WHERE attempt_id = $1', [req.valid.params.attemptId]);
    const g = rows[0];
    if (!g) throw notFound('Attempt not graded (yet)');
    if (req.user.role !== 'admin' && g.teacher_id !== req.user.id) throw forbidden('Not your exam');
    const answers = await db.query('SELECT * FROM graded_answers WHERE attempt_id = $1', [g.attempt_id]);
    res.json({
      grading: {
        attemptId: g.attempt_id,
        examId: g.exam_id,
        studentId: g.student_id,
        autoScore: g.auto_score,
        autoMax: g.auto_max,
        maxScore: g.max_score,
        manualPending: g.manual_pending,
        gradedAt: g.graded_at,
        answers: answers.rows.map((a) => ({
          questionId: a.question_id,
          type: a.type,
          answer: a.answer,
          correct: a.correct,
          score: a.score,
          maxMarks: a.max_marks,
        })),
      },
    });
  });

  return router;
}
