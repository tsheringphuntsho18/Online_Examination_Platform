import express from 'express';
import { z, validate, schemas } from '@exam/common';
import { toCourse, loadCourse, isEnrolled } from './model.js';

export function internalRoutes({ db }) {
  const router = express.Router();

  router.get('/courses/:id', validate({ params: schemas.idParam() }), async (req, res) => {
    res.json({ course: toCourse(await loadCourse(db, req.valid.params.id)) });
  });

  router.get('/courses/:id/enrolments', validate({ params: schemas.idParam() }), async (req, res) => {
    await loadCourse(db, req.valid.params.id);
    const { rows } = await db.query('SELECT student_id FROM enrolments WHERE course_id = $1', [req.valid.params.id]);
    res.json({ studentIds: rows.map((r) => r.student_id) });
  });

  router.get(
    '/courses/:id/enrolments/:studentId',
    validate({ params: z.object({ id: z.uuid(), studentId: z.uuid() }) }),
    async (req, res) => {
      res.json({ enrolled: await isEnrolled(db, req.valid.params.id, req.valid.params.studentId) });
    },
  );

  router.get('/students/:id/courses', validate({ params: schemas.idParam() }), async (req, res) => {
    const { rows } = await db.query('SELECT course_id FROM enrolments WHERE student_id = $1', [req.valid.params.id]);
    res.json({ courseIds: rows.map((r) => r.course_id) });
  });

  return router;
}
