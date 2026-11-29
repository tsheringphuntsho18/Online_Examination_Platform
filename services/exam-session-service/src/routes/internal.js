import express from 'express';
import { z, validate, schemas, notFound } from '@exam/common';

export function internalRoutes({ store }) {
  const router = express.Router();

  router.get('/attempts/:id', validate({ params: schemas.idParam() }), async (req, res) => {
    const attempt = await store.get(req.valid.params.id);
    if (!attempt) throw notFound('Attempt not found');
    const { questions, ...meta } = attempt;
    res.json({ attempt: { ...meta, questionCount: questions.length } });
  });

  // Called by Answer Submission when an attempt is finalized (student submit or deadline). Idempotent.
  router.post(
    '/attempts/:id/complete',
    validate({ params: schemas.idParam(), body: z.object({ reason: z.enum(['student', 'deadline']).default('student') }) }),
    async (req, res) => {
      const attempt = await store.complete(req.valid.params.id, req.valid.body.reason);
      if (!attempt) throw notFound('Attempt not found');
      res.json({ status: attempt.status });
    },
  );

  return router;
}
