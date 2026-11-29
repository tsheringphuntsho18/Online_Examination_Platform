import { z, notFound, assertOwner } from '@exam/common';

const meta = {
  text: z.string().trim().min(1).max(5000),
  marks: z.number().positive().max(1000),
  courseId: z.uuid().nullable().optional(),
  category: z.string().trim().max(100).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
};

const option = z.object({ id: z.string().trim().min(1).max(20), text: z.string().trim().min(1).max(1000) });

/** A complete question (create, or the merged result of a PATCH). */
export const questionSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('mcq'),
      ...meta,
      options: z.array(option).min(2).max(10),
      correctAnswer: z.string().min(1),
    }),
    z.object({ type: z.literal('true_false'), ...meta, options: z.array(option).max(0).default([]), correctAnswer: z.boolean() }),
    z.object({
      type: z.literal('short_answer'),
      ...meta,
      options: z.array(option).max(0).default([]),
      correctAnswer: z.string().max(5000).nullable().default(null), // model answer for the grader
    }),
  ])
  .superRefine((q, ctx) => {
    if (q.type !== 'mcq') return;
    const ids = q.options.map((o) => o.id);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Option ids must be unique' });
    if (!ids.includes(q.correctAnswer))
      ctx.addIssue({ code: 'custom', path: ['correctAnswer'], message: 'correctAnswer must be one of the option ids' });
  });

export const toQuestion = (r, { includeAnswer = true } = {}) => ({
  id: r.id,
  ownerId: r.owner_id,
  courseId: r.course_id,
  type: r.type,
  text: r.text,
  options: r.options,
  ...(includeAnswer ? { correctAnswer: r.correct_answer } : {}),
  marks: r.marks,
  category: r.category,
  tags: r.tags,
  archived: r.archived,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function loadOwnQuestion(db, req, id) {
  const { rows } = await db.query('SELECT * FROM questions WHERE id = $1', [id]);
  if (!rows[0] || rows[0].archived) throw notFound('Question not found');
  assertOwner(req, rows[0].owner_id, 'Not your question');
  return rows[0];
}
