import express from 'express';
import { z, validate } from '@exam/common';
import { toSubmission } from '../lib/submissions.js';

export function internalRoutes({ db }) {
  const router = express.Router();

  // Exam Session registers each attempt (with its server-side deadline) before the first autosave. Idempotent.
  router.post(
    '/submissions',
    validate({
      body: z.object({
        attemptId: z.uuid(),
        examId: z.uuid(),
        scheduleId: z.uuid(),
        studentId: z.uuid(),
        questionIds: z.array(z.uuid()).min(1).max(500),
        deadline: z.iso.datetime({ offset: true }),
      }),
    }),
    async (req, res) => {
      const b = req.valid.body;
      const { rows } = await db.query(
        `INSERT INTO submissions (attempt_id, exam_id, schedule_id, student_id, question_ids, deadline)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (attempt_id) DO NOTHING RETURNING *`,
        [b.attemptId, b.examId, b.scheduleId, b.studentId, b.questionIds, b.deadline],
      );
      if (rows[0]) return res.status(201).json({ submission: toSubmission(rows[0]) });
      const existing = await db.query('SELECT * FROM submissions WHERE attempt_id = $1', [b.attemptId]);
      res.json({ submission: toSubmission(existing.rows[0]) });
    },
  );

  return router;
}
