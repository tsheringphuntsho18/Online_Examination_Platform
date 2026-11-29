// Public routes: /api/exams/* (teachers)
import express from 'express';
import { z, validate, schemas, requireRole, badRequest, conflict } from '@exam/common';
import { toExam } from '../lib/exams.js';

const selectionSchema = z
  .array(z.object({ questionId: z.uuid(), marks: z.number().positive().max(1000).optional() }))
  .max(200);
const rulesSchema = z
  .object({ shuffleQuestions: z.boolean().default(false), showResultsImmediately: z.boolean().default(false) })
  .default({ shuffleQuestions: false, showResultsImmediately: false });
const examFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).default(''),
  durationMinutes: z.number().int().min(1).max(600),
  passMarkPercent: z.number().min(0).max(100).default(50),
  rules: rulesSchema,
};

export function examRoutes({ db, store, audit, metrics }) {
  const router = express.Router();
  const created = metrics.counter({ name: 'exams_created_total', help: 'Exams created' });
  const published = metrics.counter({ name: 'exams_published_total', help: 'Exams published' });
  router.use(requireRole('teacher'));

  router.post(
    '/',
    validate({ body: z.object({ courseId: z.uuid(), ...examFields, questions: selectionSchema.default([]) }) }),
    async (req, res) => {
      const b = req.valid.body;
      await store.assertTeachesCourse(req, b.courseId);
      const resolved = await store.resolveSelection(req, b.questions);
      const exam = await db.tx(async (client) => {
        const { rows } = await client.query(
          `INSERT INTO exams (course_id, title, description, duration_minutes, pass_mark_percent, rules, created_by)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7) RETURNING id`,
          [b.courseId, b.title, b.description, b.durationMinutes, b.passMarkPercent, JSON.stringify(b.rules), req.user.id],
        );
        return store.replaceQuestions(client, rows[0].id, resolved);
      });
      created.inc();
      audit('create', 'exam', exam.id, { courseId: b.courseId, questions: resolved.length });
      res.status(201).json({ exam: { ...toExam(exam), questionCount: resolved.length } });
    },
  );

  router.get(
    '/',
    validate({ query: z.object({ courseId: z.uuid().optional(), status: z.enum(['draft', 'published', 'archived']).optional() }) }),
    async (req, res) => {
      const { courseId, status } = req.valid.query;
      const where = [];
      const params = [];
      if (req.user.role !== 'admin') {
        params.push(req.user.id);
        where.push(`created_by = $${params.length}`);
      }
      if (courseId) {
        params.push(courseId);
        where.push(`course_id = $${params.length}`);
      }
      if (status) {
        params.push(status);
        where.push(`status = $${params.length}`);
      }
      const { rows } = await db.query(
        `SELECT e.*, (SELECT count(*)::int FROM exam_questions q WHERE q.exam_id = e.id) AS question_count
         FROM exams e ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`,
        params,
      );
      res.json({ exams: rows.map(toExam) });
    },
  );

  router.get('/:id', validate({ params: schemas.idParam() }), async (req, res) => {
    const exam = await store.loadOwned(req, req.valid.params.id);
    const questions = await store.questionsFor(exam.id, true);
    res.json({ exam: { ...toExam(exam), questionCount: questions.length, questions } });
  });

  router.patch(
    '/:id',
    validate({
      params: schemas.idParam(),
      body: z
        .object({
          title: examFields.title.optional(),
          description: z.string().max(5000).optional(),
          durationMinutes: examFields.durationMinutes.optional(),
          passMarkPercent: z.number().min(0).max(100).optional(),
          rules: z.object({ shuffleQuestions: z.boolean().optional(), showResultsImmediately: z.boolean().optional() }).optional(),
        })
        .refine((b) => Object.keys(b).length > 0, 'Nothing to update'),
    }),
    async (req, res) => {
      const exam = await store.loadOwned(req, req.valid.params.id);
      store.assertDraft(exam);
      const b = req.valid.body;
      const { rows } = await db.query(
        `UPDATE exams SET title = COALESCE($2, title), description = COALESCE($3, description),
                duration_minutes = COALESCE($4, duration_minutes), pass_mark_percent = COALESCE($5, pass_mark_percent),
                rules = rules || COALESCE($6::jsonb, '{}'::jsonb), updated_at = now()
         WHERE id = $1 RETURNING *`,
        [
          exam.id,
          b.title ?? null,
          b.description ?? null,
          b.durationMinutes ?? null,
          b.passMarkPercent ?? null,
          b.rules ? JSON.stringify(b.rules) : null,
        ],
      );
      audit('update', 'exam', exam.id);
      res.json({ exam: toExam(rows[0]) });
    },
  );

  router.put(
    '/:id/questions',
    validate({ params: schemas.idParam(), body: z.object({ questions: selectionSchema }) }),
    async (req, res) => {
      const exam = await store.loadOwned(req, req.valid.params.id);
      store.assertDraft(exam);
      const resolved = await store.resolveSelection(req, req.valid.body.questions);
      const updated = await db.tx((client) => store.replaceQuestions(client, exam.id, resolved));
      audit('set_questions', 'exam', exam.id, { questions: resolved.length });
      res.json({ exam: { ...toExam(updated), questionCount: resolved.length } });
    },
  );

  // draft → published: the question list is locked from now on.
  router.post('/:id/publish', validate({ params: schemas.idParam() }), async (req, res) => {
    const exam = await store.loadOwned(req, req.valid.params.id);
    if (exam.status === 'published') return res.json({ exam: toExam(exam) }); // idempotent
    store.assertDraft(exam);
    const sel = await store.selection(exam.id);
    if (!sel.length) throw badRequest('An exam needs at least one question before it can be published');
    const { rows } = await db.query(
      `UPDATE exams SET status = 'published', published_at = now(), updated_at = now()
       WHERE id = $1 AND status = 'draft' RETURNING *`,
      [exam.id],
    );
    if (!rows[0]) throw conflict('Exam changed concurrently, retry');
    published.inc();
    audit('publish', 'exam', exam.id);
    res.json({ exam: toExam(rows[0]) });
  });

  return router;
}
