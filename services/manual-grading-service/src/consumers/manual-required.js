// Consumer for `manual-grading.requests` (grading.manual_required). Idempotent via UNIQUE(attempt_id, question_id).
export function createManualRequiredHandler({ db, logger }) {
  return async function handle({ data }) {
    const { rowCount } = await db.query(
      `INSERT INTO manual_items (attempt_id, exam_id, exam_title, course_id, teacher_id, student_id,
                                 question_id, question_text, model_answer, answer, max_marks)
       SELECT $1, $2, $3, $4, $5, $6, q, t, m, a, mx
       FROM unnest($7::uuid[], $8::text[], $9::text[], $10::jsonb[], $11::numeric[]) AS x(q, t, m, a, mx)
       ON CONFLICT (attempt_id, question_id) DO NOTHING`,
      [
        data.attemptId,
        data.examId,
        data.examTitle,
        data.courseId,
        data.teacherId,
        data.studentId,
        data.items.map((i) => i.questionId),
        data.items.map((i) => i.text),
        data.items.map((i) => (i.modelAnswer == null ? null : String(i.modelAnswer))),
        data.items.map((i) => JSON.stringify(i.answer ?? null)),
        data.items.map((i) => i.maxMarks),
      ],
    );
    logger.info({ attempt_id: data.attemptId, queued: rowCount }, 'short answers queued for manual grading');
  };
}
