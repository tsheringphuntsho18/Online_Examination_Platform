// Public routes: /api/questions/* (teachers only; responses include correct answers)
import express from 'express';
import { z, validate, schemas, requireRole } from '@exam/common';
import { questionSchema, toQuestion, loadOwnQuestion } from './model.js';

const insertSql = `INSERT INTO questions (owner_id, course_id, type, text, options, correct_answer, marks, category, tags)
                   VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9) RETURNING *`;

export function questionRoutes({ db, audit, metrics }) {
  const router = express.Router();
  const created = metrics.counter({ name: 'questions_created_total', help: 'Questions created', labelNames: ['type'] });
  router.use(requireRole('teacher'));

  router.post('/', validate({ body: questionSchema }), async (req, res) => {
    const q = req.valid.body;
    const { rows } = await db.query(insertSql, [
      req.user.id,
      q.courseId ?? null,
      q.type,
      q.text,
      JSON.stringify(q.options),
      JSON.stringify(q.correctAnswer),
      q.marks,
      q.category ?? null,
      q.tags,
    ]);
    created.inc({ type: q.type });
    audit('create', 'question', rows[0].id, { type: q.type });
    res.status(201).json({ question: toQuestion(rows[0]) });
  });

  router.get(
    '/',
    validate({
      query: schemas.pagination.extend({
        courseId: z.uuid().optional(),
        type: z.enum(['mcq', 'true_false', 'short_answer']).optional(),
        category: z.string().max(100).optional(),
        tag: z.string().max(40).optional(),
      }),
    }),
    async (req, res) => {
      const { courseId, type, category, tag, limit, offset } = req.valid.query;
      const where = ['NOT archived'];
      const params = [];
      const add = (sql, v) => {
        params.push(v);
        where.push(sql.replace('?', `$${params.length}`));
      };
      if (req.user.role !== 'admin') add('owner_id = ?', req.user.id);
      if (courseId) add('course_id = ?', courseId);
      if (type) add('type = ?', type);
      if (category) add('category = ?', category);
      if (tag) add('? = ANY(tags)', tag);
      params.push(limit, offset);
      const { rows } = await db.query(
        `SELECT * FROM questions WHERE ${where.join(' AND ')} ORDER BY created_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      res.json({ questions: rows.map((r) => toQuestion(r)) });
    },
  );

  router.get('/:id', validate({ params: schemas.idParam() }), async (req, res) => {
    res.json({ question: toQuestion(await loadOwnQuestion(db, req, req.valid.params.id)) });
  });

  // Partial update: merged with the stored question and re-validated as a whole.
  router.patch('/:id', validate({ params: schemas.idParam(), body: z.record(z.string(), z.unknown()) }), async (req, res) => {
    const row = await loadOwnQuestion(db, req, req.valid.params.id);
    const current = toQuestion(row);
    const merged = questionSchema.parse({
      type: current.type,
      text: current.text,
      marks: current.marks,
      courseId: current.courseId,
      category: current.category,
      tags: current.tags,
      options: current.options,
      correctAnswer: current.correctAnswer,
      ...req.valid.body,
    });
    const { rows } = await db.query(
      `UPDATE questions SET course_id = $2, type = $3, text = $4, options = $5::jsonb, correct_answer = $6::jsonb,
              marks = $7, category = $8, tags = $9, updated_at = now() WHERE id = $1 RETURNING *`,
      [
        row.id,
        merged.courseId ?? null,
        merged.type,
        merged.text,
        JSON.stringify(merged.options),
        JSON.stringify(merged.correctAnswer),
        merged.marks,
        merged.category ?? null,
        merged.tags,
      ],
    );
    audit('update', 'question', row.id);
    res.json({ question: toQuestion(rows[0]) });
  });

  // Soft delete: exams referencing the question keep working.
  router.delete('/:id', validate({ params: schemas.idParam() }), async (req, res) => {
    const row = await loadOwnQuestion(db, req, req.valid.params.id);
    await db.query('UPDATE questions SET archived = true, updated_at = now() WHERE id = $1', [row.id]);
    audit('archive', 'question', row.id);
    res.status(204).end();
  });

  return router;
}
