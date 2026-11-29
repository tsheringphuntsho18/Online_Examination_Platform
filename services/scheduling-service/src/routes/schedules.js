// Public routes: /api/schedules/*
import express from 'express';
import {
  z,
  validate,
  schemas,
  requireAuth,
  requireRole,
  badRequest,
  forbidden,
  conflict,
  UpstreamError,
} from '@exam/common';
import { toSchedule, loadSchedule } from '../lib/schedules.js';

export function scheduleRoutes({ db, exams, courses, outbox, audit, metrics }) {
  const router = express.Router();
  const created = metrics.counter({ name: 'schedules_created_total', help: 'Exam windows scheduled' });

  const assertOwner = (req, s) => {
    if (req.user.role !== 'admin' && s.created_by !== req.user.id) throw forbidden('Not your schedule');
  };

  router.post(
    '/',
    requireRole('teacher'),
    validate({ body: z.object({ examId: z.uuid(), startAt: schemas.isoDate, endAt: schemas.isoDate }) }),
    async (req, res) => {
      const { examId, startAt, endAt } = req.valid.body;
      const start = Date.parse(startAt);
      const end = Date.parse(endAt);
      if (end <= start) throw badRequest('endAt must be after startAt');
      if (end <= Date.now()) throw badRequest('The window must end in the future');

      let exam;
      try {
        ({ exam } = await exams.get(`/internal/exams/${examId}`));
      } catch (err) {
        if (err instanceof UpstreamError && err.status === 404) throw badRequest('Exam does not exist');
        throw err;
      }
      if (req.user.role !== 'admin' && exam.createdBy !== req.user.id) throw forbidden('Not your exam');
      if (exam.status !== 'published') throw conflict('Publish the exam before scheduling it', undefined, 'EXAM_NOT_PUBLISHED');

      // Enrolled students are notified via exam.scheduled, written in the same transaction as the schedule.
      const { studentIds } = await courses.get(`/internal/courses/${exam.courseId}/enrolments`);
      const schedule = await db.tx(async (c) => {
        const { rows } = await c.query(
          `INSERT INTO schedules (exam_id, course_id, exam_title, duration_minutes, start_at, end_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [exam.id, exam.courseId, exam.title, exam.durationMinutes, new Date(start), new Date(end), req.user.id],
        );
        const sch = rows[0];
        await outbox.add(c, 'exam.scheduled', {
          scheduleId: sch.id,
          examId: exam.id,
          examTitle: exam.title,
          courseId: exam.courseId,
          startAt: sch.start_at,
          endAt: sch.end_at,
          durationMinutes: exam.durationMinutes,
          studentIds,
        });
        return sch;
      });
      outbox.kick();
      created.inc();
      audit('create', 'schedule', schedule.id, { examId: exam.id, startAt, endAt });
      res.status(201).json({ schedule: toSchedule(schedule) });
    },
  );

  router.get('/', requireRole('teacher'), validate({ query: z.object({ examId: z.uuid().optional() }) }), async (req, res) => {
    const where = [];
    const params = [];
    if (req.user.role !== 'admin') {
      params.push(req.user.id);
      where.push(`created_by = $${params.length}`);
    }
    if (req.valid.query.examId) {
      params.push(req.valid.query.examId);
      where.push(`exam_id = $${params.length}`);
    }
    const { rows } = await db.query(
      `SELECT * FROM schedules ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY start_at DESC`,
      params,
    );
    const now = Date.now();
    res.json({ schedules: rows.map((r) => toSchedule(r, now)), serverNow: new Date(now).toISOString() });
  });

  // Student dashboard: windows for the courses the student is enrolled in.
  router.get('/mine', requireAuth, async (req, res) => {
    const { courseIds } = await courses.get(`/internal/students/${req.user.id}/courses`);
    const { rows } = courseIds.length
      ? await db.query(
          `SELECT * FROM schedules WHERE course_id = ANY($1::uuid[]) AND end_at > now() - interval '30 days'
           ORDER BY start_at`,
          [courseIds],
        )
      : { rows: [] };
    const now = Date.now();
    res.json({ schedules: rows.map((r) => toSchedule(r, now)), serverNow: new Date(now).toISOString() });
  });

  router.get('/:id', requireAuth, validate({ params: schemas.idParam() }), async (req, res) => {
    const s = await loadSchedule(db, req.valid.params.id);
    if (req.user.role === 'student') {
      const { enrolled } = await courses.get(`/internal/courses/${s.course_id}/enrolments/${req.user.id}`);
      if (!enrolled) throw forbidden('You are not enrolled in this course');
    } else assertOwner(req, s);
    res.json({ schedule: toSchedule(s), serverNow: new Date().toISOString() });
  });

  router.delete('/:id', requireRole('teacher'), validate({ params: schemas.idParam() }), async (req, res) => {
    const s = await loadSchedule(db, req.valid.params.id);
    assertOwner(req, s);
    const { rowCount } = await db.query('DELETE FROM schedules WHERE id = $1 AND start_at > now()', [s.id]);
    if (!rowCount) throw conflict('A window that has already started cannot be deleted', undefined, 'WINDOW_STARTED');
    audit('delete', 'schedule', s.id);
    res.status(204).end();
  });

  return router;
}
