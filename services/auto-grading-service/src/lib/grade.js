// Pure grading logic: objective questions are scored, short answers are routed to manual grading.

function normalizeBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string' && ['true', 'false'].includes(v.toLowerCase())) return v.toLowerCase() === 'true';
  return null;
}

/**
 * @param questions answer-key questions [{id, type, text, marks, correctAnswer}]
 * @param answers   submitted answers [{questionId, answer}]
 */
export function gradeAttempt(questions, answers) {
  const given = new Map(answers.map((a) => [a.questionId, a.answer]));
  const items = questions.map((q) => {
    const answer = given.has(q.id) ? given.get(q.id) : null;
    const maxMarks = Number(q.marks);
    if (q.type === 'short_answer') {
      return { questionId: q.id, type: q.type, answer, correct: null, score: null, maxMarks, manual: true, q };
    }
    let correct = false;
    if (q.type === 'mcq') correct = answer !== null && String(answer) === String(q.correctAnswer);
    if (q.type === 'true_false') correct = normalizeBool(answer) !== null && normalizeBool(answer) === normalizeBool(q.correctAnswer);
    return { questionId: q.id, type: q.type, answer, correct, score: correct ? maxMarks : 0, maxMarks, manual: false, q };
  });
  const auto = items.filter((i) => !i.manual);
  return {
    items,
    autoScore: auto.reduce((s, i) => s + i.score, 0),
    autoMax: auto.reduce((s, i) => s + i.maxMarks, 0),
    manual: items.filter((i) => i.manual),
    maxScore: items.reduce((s, i) => s + i.maxMarks, 0),
  };
}
