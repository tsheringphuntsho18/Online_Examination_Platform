// Exam persistence + the cross-service lookups it needs (course ownership, question details).
import { notFound, forbidden, badRequest, conflict, UpstreamError } from '@exam/common';

export const toExam = (r) => ({
  id: r.id,
  courseId: r.course_id,
  title: r.title,
  description: r.description,
  durationMinutes: r.duration_minutes,
  passMarkPercent: r.pass_mark_percent,
  rules: r.rules,
  status: r.status,
  totalMarks: r.total_marks,
  createdBy: r.created_by,
  publishedAt: r.published_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ...(r.question_count !== undefined ? { questionCount: r.question_count } : {}),
});

export function createExamStore({ db, courses, questionBank }) {
  async function load(id) {
    const { rows } = await db.query('SELECT * FROM exams WHERE id = $1', [id]);
    if (!rows[0]) throw notFound('Exam not found');
    return rows[0];
  }

  async function loadOwned(req, id) {
    const exam = await load(id);
    if (req.user.role !== 'admin' && exam.created_by !== req.user.id) throw forbidden('Not your exam');
    return exam;
  }

  function assertDraft(exam) {
    if (exam.status !== 'draft') throw conflict('Only draft exams can be changed', { status: exam.status }, 'EXAM_LOCKED');
  }

  async function assertTeachesCourse(req, courseId) {
    let course;
    try {
      ({ course } = await courses.get(`/internal/courses/${courseId}`));
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 404) throw badRequest('Course does not exist');
      throw err;
    }
    if (req.user.role !== 'admin' && course.teacherId !== req.user.id) throw forbidden('You do not teach this course');
    return course;
  }

  /** Fetch questions from the bank, keyed by id. */
  async function fetchQuestions(ids, includeAnswers) {
    if (!ids.length) return new Map();
    const { questions } = await questionBank.post('/internal/questions/batch', { ids, includeAnswers }, { idempotent: true });
    return new Map(questions.map((q) => [q.id, q]));
  }

  /** Validate a question selection and resolve marks (default = the question's own marks). */
  async function resolveSelection(req, selection) {
    const ids = selection.map((s) => s.questionId);
    if (new Set(ids).size !== ids.length) throw badRequest('A question can only be used once per exam');
    const found = await fetchQuestions(ids, false);
    const problems = [];
    const resolved = selection.map((s, i) => {
      const q = found.get(s.questionId);
      if (!q) problems.push({ questionId: s.questionId, problem: 'not found' });
      else if (q.archived) problems.push({ questionId: s.questionId, problem: 'archived' });
      else if (req.user.role !== 'admin' && q.ownerId !== req.user.id) problems.push({ questionId: s.questionId, problem: 'not yours' });
      return { questionId: s.questionId, position: i, marks: s.marks ?? q?.marks };
    });
    if (problems.length) throw badRequest('Invalid question selection', { problems });
    return resolved;
  }

  async function replaceQuestions(client, examId, resolved) {
    await client.query('DELETE FROM exam_questions WHERE exam_id = $1', [examId]);
    if (resolved.length) {
      await client.query(
        `INSERT INTO exam_questions (exam_id, question_id, position, marks)
         SELECT $1, * FROM unnest($2::uuid[], $3::int[], $4::numeric[])`,
        [examId, resolved.map((r) => r.questionId), resolved.map((r) => r.position), resolved.map((r) => r.marks)],
      );
    }
    const total = resolved.reduce((sum, r) => sum + Number(r.marks), 0);
    const { rows } = await client.query('UPDATE exams SET total_marks = $2, updated_at = now() WHERE id = $1 RETURNING *', [
      examId,
      total,
    ]);
    return rows[0];
  }

  async function selection(examId) {
    const { rows } = await db.query(
      'SELECT question_id, position, marks FROM exam_questions WHERE exam_id = $1 ORDER BY position',
      [examId],
    );
    return rows;
  }

  /** Ordered questions with exam marks. includeAnswers=false strips correct answers (student paper). */
  async function questionsFor(examId, includeAnswers) {
    const sel = await selection(examId);
    const qs = await fetchQuestions(
      sel.map((s) => s.question_id),
      includeAnswers,
    );
    return sel.map((s) => {
      const q = qs.get(s.question_id);
      if (!q) throw new Error(`question ${s.question_id} missing from question bank`);
      return {
        id: q.id,
        type: q.type,
        text: q.text,
        options: q.options,
        marks: s.marks,
        position: s.position,
        ...(includeAnswers ? { correctAnswer: q.correctAnswer } : {}),
      };
    });
  }

  return { load, loadOwned, assertDraft, assertTeachesCourse, resolveSelection, replaceQuestions, questionsFor, selection };
}
