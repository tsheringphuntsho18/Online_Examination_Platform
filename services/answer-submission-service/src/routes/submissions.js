// Public routes: /api/submissions/*
import express from 'express';
import { z, validate, requireRole, requireAuth, notFound, forbidden } from '@exam/common';
import { toSubmission, toAnswer } from '../lib/submissions.js';

const answerValue = z.union([z.string().max(5000), z.boolean(), z.null()]);
const attemptParam = z.object({ attemptId: z.uuid() });

export function submissionRoutes({ db, service, audit }) {
  const router = express.Router();

  router.get('/:attemptId', requireAuth, validate({ params: attemptParam }), async (req, res) => {
    const { rows } = await db.query('SELECT * FROM submissions WHERE attempt_id = $1', [req.valid.params.attemptId]);
    const sub = rows[0];
    if (!sub) throw notFound('Attempt not found');
    if (req.user.role === 'student' && sub.student_id !== req.user.id) throw forbidden('Not your attempt');
    const answers = await service.loadAnswers(db, sub.attempt_id);
    res.json({ submission: toSubmission(sub), answers: answers.map(toAnswer) });
  });

  router.put(
    '/:attemptId/answers/:questionId',
    requireRole('student'),
    validate({ params: attemptParam.extend({ questionId: z.uuid() }), body: z.object({ answer: answerValue }) }),
    async (req, res) => {
      const { attemptId, questionId } = req.valid.params;
      const savedAt = await service.saveAnswers(attemptId, req.user.id, [{ questionId, answer: req.valid.body.answer }]);
      res.json({ questionId, savedAt });
    },
  );

  // Periodic flush of all dirty answers in one request.
  router.put(
    '/:attemptId/answers',
    requireRole('student'),
    validate({
      params: attemptParam,
      body: z.object({ answers: z.array(z.object({ questionId: z.uuid(), answer: answerValue })).min(1).max(200) }),
    }),
    async (req, res) => {
      const savedAt = await service.saveAnswers(req.valid.params.attemptId, req.user.id, req.valid.body.answers);
      res.json({ saved: req.valid.body.answers.length, savedAt });
    },
  );

  router.post('/:attemptId/submit', requireRole('student'), validate({ params: attemptParam }), async (req, res) => {
    const { sub, already } = await service.submit(req.valid.params.attemptId, req.user.id);
    if (!already) audit('submit', 'attempt', sub.attempt_id, { reason: sub.submit_reason, examId: sub.exam_id });
    res.status(already ? 200 : 202).json({ submission: toSubmission(sub), alreadySubmitted: already });
  });

  return router;
}
