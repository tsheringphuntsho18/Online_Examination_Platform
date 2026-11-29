import express from 'express';
import { z, validate } from '@exam/common';
import { toQuestion } from './model.js';

export function internalRoutes({ db }) {
  const router = express.Router();

  // Archived questions are included: published exams may still reference them.
  router.post(
    '/questions/batch',
    validate({ body: z.object({ ids: z.array(z.uuid()).max(500), includeAnswers: z.boolean().default(false) }) }),
    async (req, res) => {
      const { ids, includeAnswers } = req.valid.body;
      const { rows } = await db.query('SELECT * FROM questions WHERE id = ANY($1::uuid[])', [ids]);
      res.json({ questions: rows.map((r) => toQuestion(r, { includeAnswer: includeAnswers })) });
    },
  );

  return router;
}
