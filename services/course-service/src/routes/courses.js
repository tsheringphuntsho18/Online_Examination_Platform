// Public routes: /api/courses/*
import express from 'express';
import { z, validate, schemas, requireAuth, requireRole, badRequest, conflict, forbidden } from '@exam/common';
import { toCourse, toModule, loadCourse, assertCourseOwner, isEnrolled } from './model.js';

const courseId = schemas.idParam();

export function courseRoutes({ db, users, audit, metrics }) {
  const router = express.Router();
  const created = metrics.counter({ name: 'courses_created_total', help: 'Courses created' });
  const enrolled = metrics.counter({ name: 'enrolments_total', help: 'Students enrolled', labelNames: ['action'] });

  router.post(
    '/',
    requireRole('teacher'),
    validate({
      body: z.object({
        code: z.string().trim().min(2).max(20).toUpperCase(),
        title: z.string().trim().min(1).max(200),
        description: z.string().max(2000).default(''),
      }),
    }),
    async (req, res) => {
      const { code, title, description } = req.valid.body;
      try {
        const { rows } = await db.query(
          'INSERT INTO courses (code, title, description, teacher_id) VALUES ($1, $2, $3, $4) RETURNING *',
          [code, title, description, req.user.id],
        );
        created.inc();
        audit('create', 'course', rows[0].id, { code });
        res.status(201).json({ course: toCourse(rows[0]) });
      } catch (err) {
        if (err.code === '23505') throw conflict(`Course code ${code} already exists`, undefined, 'CODE_TAKEN');
        throw err;
      }
    },
  );

  // teacher: own courses · student: enrolled courses · admin: all
  router.get('/', requireAuth, async (req, res) => {
    const base = `SELECT c.*, (SELECT count(*)::int FROM enrolments e WHERE e.course_id = c.id) AS enrolment_count FROM courses c`;
    let q;
    if (req.user.role === 'admin') q = db.query(`${base} ORDER BY c.code`);
    else if (req.user.role === 'teacher') q = db.query(`${base} WHERE c.teacher_id = $1 ORDER BY c.code`, [req.user.id]);
    else
      q = db.query(
        `${base} WHERE c.id IN (SELECT course_id FROM enrolments WHERE student_id = $1) ORDER BY c.code`,
        [req.user.id],
      );
    const { rows } = await q;
    res.json({ courses: rows.map(toCourse) });
  });

  router.get('/:id', requireAuth, validate({ params: courseId }), async (req, res) => {
    const course = await loadCourse(db, req.valid.params.id);
    if (req.user.role === 'student') {
      if (!(await isEnrolled(db, course.id, req.user.id))) throw forbidden('You are not enrolled in this course');
    } else assertCourseOwner(req, course);
    const modules = await db.query('SELECT * FROM course_modules WHERE course_id = $1 ORDER BY position, created_at', [
      course.id,
    ]);
    res.json({ course: { ...toCourse(course), modules: modules.rows.map(toModule) } });
  });

  router.patch(
    '/:id',
    requireRole('teacher'),
    validate({
      params: courseId,
      body: z
        .object({ title: z.string().trim().min(1).max(200).optional(), description: z.string().max(2000).optional() })
        .refine((b) => Object.keys(b).length > 0, 'Nothing to update'),
    }),
    async (req, res) => {
      const course = await loadCourse(db, req.valid.params.id);
      assertCourseOwner(req, course);
      const { title, description } = req.valid.body;
      const { rows } = await db.query(
        `UPDATE courses SET title = COALESCE($1, title), description = COALESCE($2, description), updated_at = now()
         WHERE id = $3 RETURNING *`,
        [title ?? null, description ?? null, course.id],
      );
      audit('update', 'course', course.id);
      res.json({ course: toCourse(rows[0]) });
    },
  );

  router.post(
    '/:id/modules',
    requireRole('teacher'),
    validate({
      params: courseId,
      body: z.object({ title: z.string().trim().min(1).max(200), position: z.number().int().min(0).optional() }),
    }),
    async (req, res) => {
      const course = await loadCourse(db, req.valid.params.id);
      assertCourseOwner(req, course);
      const { title, position } = req.valid.body;
      const { rows } = await db.query(
        `INSERT INTO course_modules (course_id, title, position)
         VALUES ($1, $2, COALESCE($3, (SELECT count(*) FROM course_modules WHERE course_id = $1))) RETURNING *`,
        [course.id, title, position ?? null],
      );
      audit('add_module', 'course', course.id, { moduleId: rows[0].id });
      res.status(201).json({ module: toModule(rows[0]) });
    },
  );

  router.get('/:id/enrolments', requireRole('teacher'), validate({ params: courseId }), async (req, res) => {
    const course = await loadCourse(db, req.valid.params.id);
    assertCourseOwner(req, course);
    const { rows } = await db.query(
      'SELECT student_id, enrolled_at FROM enrolments WHERE course_id = $1 ORDER BY enrolled_at',
      [course.id],
    );
    // Enrich with names (best effort: the list still works if user-service is down).
    let byId = {};
    if (rows.length) {
      try {
        const { users: list } = await users.post('/internal/users/batch', { ids: rows.map((r) => r.student_id) }, { idempotent: true });
        byId = Object.fromEntries(list.map((u) => [u.id, u]));
      } catch {
        /* names omitted */
      }
    }
    res.json({
      enrolments: rows.map((r) => ({
        studentId: r.student_id,
        enrolledAt: r.enrolled_at,
        fullName: byId[r.student_id]?.fullName,
        email: byId[r.student_id]?.email,
      })),
    });
  });

  router.post(
    '/:id/enrolments',
    requireRole('teacher'),
    validate({ params: courseId, body: z.object({ studentIds: z.array(z.uuid()).min(1).max(500) }) }),
    async (req, res) => {
      const course = await loadCourse(db, req.valid.params.id);
      assertCourseOwner(req, course);
      const ids = [...new Set(req.valid.body.studentIds)];
      // Only real, active students can be enrolled.
      const { users: found } = await users.post('/internal/users/batch', { ids }, { idempotent: true });
      const students = new Set(found.filter((u) => u.role === 'student' && u.status === 'active').map((u) => u.id));
      const invalid = ids.filter((id) => !students.has(id));
      if (invalid.length) throw badRequest('Some ids are not active students', { invalid });
      const { rowCount } = await db.query(
        `INSERT INTO enrolments (course_id, student_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
        [course.id, ids],
      );
      enrolled.inc({ action: 'enrol' }, rowCount);
      audit('enrol', 'course', course.id, { added: rowCount, requested: ids.length });
      res.status(201).json({ added: rowCount, alreadyEnrolled: ids.length - rowCount });
    },
  );

  router.delete(
    '/:id/enrolments/:studentId',
    requireRole('teacher'),
    validate({ params: z.object({ id: z.uuid(), studentId: z.uuid() }) }),
    async (req, res) => {
      const course = await loadCourse(db, req.valid.params.id);
      assertCourseOwner(req, course);
      const { rowCount } = await db.query('DELETE FROM enrolments WHERE course_id = $1 AND student_id = $2', [
        course.id,
        req.valid.params.studentId,
      ]);
      if (rowCount) {
        enrolled.inc({ action: 'unenrol' });
        audit('unenrol', 'course', course.id, { studentId: req.valid.params.studentId });
      }
      res.status(204).end();
    },
  );

  return router;
}
