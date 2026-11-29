#!/usr/bin/env node
// End-to-end smoke test through the API Gateway. Exits non-zero on the first failure.
// Phase 1 pilot coverage: gateway + auth + user. The full exam flow (§8) is added as services land.
import { api, login, waitForStack, runner, assert, poll, sleep } from './lib/api.mjs';

const ADMIN_EMAIL = process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@rub.edu.bt';
const ADMIN_PASSWORD = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'Admin#12345';
const run = `${Date.now().toString(36)}`;
const PASSWORD = 'Smoke#12345';

const r = runner('Exam platform smoke test');

const admin = await r.step('admin can log in (bootstrap admin)', () =>
  waitForStack({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
);

await r.step('gateway rejects requests without a token', async () => {
  await api('GET', '/api/users/me', { expect: 401 });
});

await r.step('gateway never routes /internal', async () => {
  await api('POST', '/api/users/internal/users/batch', { token: admin.accessToken, body: { ids: [] }, expect: 404 });
});

const teacher = await r.step('admin creates a teacher', async () => {
  const email = `teacher.${run}@rub.edu.bt`;
  const { data } = await api('POST', '/api/auth/users', {
    token: admin.accessToken,
    body: { email, password: PASSWORD, fullName: 'Smoke Teacher', role: 'teacher' },
    expect: 201,
  });
  assert(data.user.role === 'teacher', 'role is teacher');
  return { ...data.user, ...(await login(email, PASSWORD)) };
});

const student = await r.step('student self-registers (always role=student)', async () => {
  const { data } = await api('POST', '/api/auth/register', {
    body: { email: `student.${run}@rub.edu.bt`, password: PASSWORD, fullName: 'Smoke Student' },
    expect: 201,
  });
  assert(data.user.role === 'student' && data.accessToken && data.refreshToken, 'tokens issued');
  return data;
});

await r.step('only @rub.edu.bt emails can register (also for admin-created accounts)', async () => {
  const { data: cfg } = await api('GET', '/api/auth/config');
  assert(cfg.allowedEmailDomains.includes('rub.edu.bt'), 'policy exposed');
  const { data } = await api('POST', '/api/auth/register', {
    body: { email: `outsider.${run}@gmail.com`, password: PASSWORD, fullName: 'Outsider' },
    expect: 400,
  });
  assert(data.error.code === 'EMAIL_DOMAIN_NOT_ALLOWED', 'EMAIL_DOMAIN_NOT_ALLOWED');
  await api('POST', '/api/auth/users', {
    token: admin.accessToken,
    body: { email: `teacher.${run}@example.com`, password: PASSWORD, fullName: 'X', role: 'teacher' },
    expect: 400,
  });
  // subdomains of the allowed domain are accepted
  await api('POST', '/api/auth/register', {
    body: { email: `sub.${run}@cst.rub.edu.bt`, password: PASSWORD, fullName: 'Subdomain Student' },
    expect: 201,
  });
});

await r.step('duplicate registration is rejected (409)', async () => {
  await api('POST', '/api/auth/register', {
    body: { email: student.user.email, password: PASSWORD, fullName: 'Dup' },
    expect: 409,
  });
});

await r.step('invalid input is rejected with VALIDATION_ERROR', async () => {
  const { data } = await api('POST', '/api/auth/register', { body: { email: 'x' }, expect: 400 });
  assert(data.error.code === 'VALIDATION_ERROR', 'error code');
});

await r.step('GET /api/auth/me returns the profile (auth → user)', async () => {
  const { data } = await api('GET', '/api/auth/me', { token: student.accessToken });
  assert(data.user.id === student.user.id, 'same user');
});

await r.step('student cannot list users (403)', async () => {
  await api('GET', '/api/users', { token: student.accessToken, expect: 403 });
});

await r.step('teacher can list students', async () => {
  const { data } = await api('GET', '/api/users?role=student&limit=200', { token: teacher.accessToken });
  assert(data.users.some((u) => u.id === student.user.id), 'student listed');
});

const rotated = await r.step('refresh token rotates (old one becomes invalid)', async () => {
  const { data } = await api('POST', '/api/auth/refresh', { body: { refreshToken: student.refreshToken } });
  await api('POST', '/api/auth/refresh', { body: { refreshToken: student.refreshToken }, expect: 401 });
  return data;
});

await r.step('admin disables the student → login refused', async () => {
  await api('PATCH', `/api/users/${student.user.id}/status`, { token: admin.accessToken, body: { status: 'disabled' } });
  await api('POST', '/api/auth/login', { body: { email: student.user.email, password: PASSWORD }, expect: 403 });
  await api('PATCH', `/api/users/${student.user.id}/status`, { token: admin.accessToken, body: { status: 'active' } });
});

await r.step('logout revokes the refresh token', async () => {
  await api('POST', '/api/auth/logout', { token: rotated.accessToken, body: { refreshToken: rotated.refreshToken }, expect: 204 });
  await api('POST', '/api/auth/refresh', { body: { refreshToken: rotated.refreshToken }, expect: 401 });
});

// ---------------------------------------------------------------- course, questions, exam, schedule
const T = { token: teacher.accessToken };
const S = { token: student.accessToken };

// A fresh student (the first one was logged out above).
const stu = await r.step('second student registers', async () =>
  (await api('POST', '/api/auth/register', {
    body: { email: `student2.${run}@rub.edu.bt`, password: PASSWORD, fullName: 'Smoke Student 2' },
    expect: 201,
  })).data,
);
const S2 = { token: stu.accessToken };

const course = await r.step('teacher creates a course', async () => {
  const { data } = await api('POST', '/api/courses', {
    ...T,
    body: { code: `SMK${run.slice(-5)}`, title: 'Smoke Testing 101' },
    expect: 201,
  });
  return data.course;
});

await r.step('teacher enrols the student (non-students rejected)', async () => {
  await api('POST', `/api/courses/${course.id}/enrolments`, { ...T, body: { studentIds: [teacher.id] }, expect: 400 });
  const { data } = await api('POST', `/api/courses/${course.id}/enrolments`, { ...T, body: { studentIds: [stu.user.id] }, expect: 201 });
  assert(data.added === 1, 'one enrolment added');
  const { data: list } = await api('GET', `/api/courses/${course.id}/enrolments`, T);
  assert(list.enrolments[0].fullName === 'Smoke Student 2', 'enrolment enriched with name');
});

await r.step('enrolled student sees the course; others get 403', async () => {
  const { data } = await api('GET', '/api/courses', S2);
  assert(data.courses.some((c) => c.id === course.id), 'course listed for student');
  await api('GET', `/api/courses/${course.id}`, { ...S, expect: 403 });
});

const questions = await r.step('teacher creates MCQ, true/false and short-answer questions', async () => {
  const mk = async (body) => (await api('POST', '/api/questions', { ...T, body: { courseId: course.id, ...body }, expect: 201 })).data.question;
  return [
    await mk({ type: 'mcq', text: '2 + 2 = ?', options: [{ id: 'a', text: '3' }, { id: 'b', text: '4' }, { id: 'c', text: '5' }], correctAnswer: 'b', marks: 2, tags: ['math'] }),
    await mk({ type: 'true_false', text: 'Kubernetes schedules pods.', correctAnswer: true, marks: 1 }),
    await mk({ type: 'short_answer', text: 'What does HPA stand for?', correctAnswer: 'Horizontal Pod Autoscaler', marks: 3 }),
  ];
});

await r.step('question validation: MCQ answer must be an option; students cannot read the bank', async () => {
  await api('POST', '/api/questions', {
    ...T,
    body: { type: 'mcq', text: 'x', options: [{ id: 'a', text: '1' }, { id: 'b', text: '2' }], correctAnswer: 'z', marks: 1 },
    expect: 400,
  });
  await api('GET', '/api/questions', { ...S2, expect: 403 });
});

const exam = await r.step('teacher creates an exam with the questions', async () => {
  const { data } = await api('POST', '/api/exams', {
    ...T,
    body: {
      courseId: course.id,
      title: 'Smoke Exam',
      durationMinutes: 10,
      passMarkPercent: 50,
      questions: questions.map((q) => ({ questionId: q.id })),
    },
    expect: 201,
  });
  assert(data.exam.totalMarks === 6 && data.exam.questionCount === 3, 'total marks = 6');
  return data.exam;
});

await r.step('scheduling a draft exam is refused; publish locks it', async () => {
  const now = Date.now();
  await api('POST', '/api/schedules', {
    ...T,
    body: { examId: exam.id, startAt: new Date(now).toISOString(), endAt: new Date(now + 3600e3).toISOString() },
    expect: 409,
  });
  await api('POST', `/api/exams/${exam.id}/publish`, T);
  await api('PUT', `/api/exams/${exam.id}/questions`, { ...T, body: { questions: [] }, expect: 409 });
});

const schedule = await r.step('teacher schedules a window that is open now', async () => {
  const now = Date.now();
  const { data } = await api('POST', '/api/schedules', {
    ...T,
    body: { examId: exam.id, startAt: new Date(now - 60e3).toISOString(), endAt: new Date(now + 3600e3).toISOString() },
    expect: 201,
  });
  assert(data.schedule.state === 'open', 'window open');
  return data.schedule;
});

await r.step('student sees the open window on the dashboard', async () => {
  const { data } = await api('GET', '/api/schedules/mine', S2);
  const mine = data.schedules.find((s) => s.id === schedule.id);
  assert(mine?.state === 'open' && mine.examTitle === 'Smoke Exam', 'schedule listed as open');
  await api('GET', `/api/schedules/${schedule.id}`, { ...S, expect: 403 });
});

// ---------------------------------------------------------------- exam session, autosave, submit, auto-grading
const [qMcq, qTf, qShort] = questions;

const attempt = await r.step('student starts the exam: questions served WITHOUT answers', async () => {
  const { data } = await api('POST', '/api/sessions', { ...S2, body: { scheduleId: schedule.id }, expect: 201 });
  assert(data.attempt.status === 'active' && data.attempt.remainingSeconds > 500, 'active with ~10 min left');
  assert(data.questions.length === 3 && data.questions.every((q) => !('correctAnswer' in q)), 'answers stripped');
  return data.attempt;
});

await r.step('starting again resumes the same attempt; non-enrolled student is refused', async () => {
  const { data } = await api('POST', '/api/sessions', { ...S2, body: { scheduleId: schedule.id } });
  assert(data.resumed === true && data.attempt.id === attempt.id, 'same attempt');
  const { data: err } = await api('POST', '/api/sessions', { ...S, body: { scheduleId: schedule.id }, expect: 403 });
  assert(err.error.code === 'NOT_ENROLLED', 'NOT_ENROLLED');
});

await r.step('autosave per question + batch flush; foreign question rejected', async () => {
  await api('PUT', `/api/submissions/${attempt.id}/answers/${qMcq.id}`, { ...S2, body: { answer: 'a' } });
  await api('PUT', `/api/submissions/${attempt.id}/answers/${qMcq.id}`, { ...S2, body: { answer: 'b' } }); // overwrite
  await api('PUT', `/api/submissions/${attempt.id}/answers`, {
    ...S2,
    body: { answers: [{ questionId: qTf.id, answer: true }, { questionId: qShort.id, answer: 'Horizontal Pod Autoscaler' }] },
  });
  await api('PUT', `/api/submissions/${attempt.id}/answers/${course.id}`, { ...S2, body: { answer: 'x' }, expect: 400 });
  await api('PUT', `/api/submissions/${attempt.id}/answers/${qMcq.id}`, { ...S, body: { answer: 'c' }, expect: 403 });
});

await r.step('proctoring records browser events and flags the attempt at the threshold', async () => {
  let last;
  for (const type of ['tab_hidden', 'window_blur', 'paste']) {
    last = (await api('POST', '/api/proctoring/events', { ...S2, body: { attemptId: attempt.id, type }, expect: 201 })).data;
  }
  assert(last.flagCount === 3 && last.flagged, 'flagged after 3 events');
  await api('POST', '/api/proctoring/events', { ...S, body: { attemptId: attempt.id, type: 'copy' }, expect: 403 });
  const { data } = await api('GET', `/api/proctoring/flags?examId=${exam.id}`, T);
  assert(data.flags.some((f) => f.attemptId === attempt.id && f.flagCount === 3), 'teacher sees the flag');
});

await r.step('saved answers come back on resume (refresh-safe)', async () => {
  const { data } = await api('GET', `/api/submissions/${attempt.id}`, S2);
  const byQ = Object.fromEntries(data.answers.map((a) => [a.questionId, a.answer]));
  assert(byQ[qMcq.id] === 'b' && byQ[qTf.id] === true && byQ[qShort.id].startsWith('Horizontal'), 'answers persisted');
});

await r.step('final submit (idempotent); later saves are rejected', async () => {
  await api('POST', `/api/submissions/${attempt.id}/submit`, { ...S2, expect: 202 });
  const { data } = await api('POST', `/api/submissions/${attempt.id}/submit`, { ...S2, expect: 200 });
  assert(data.alreadySubmitted, 'second submit is a no-op');
  const { data: err } = await api('PUT', `/api/submissions/${attempt.id}/answers/${qMcq.id}`, { ...S2, body: { answer: 'a' }, expect: 409 });
  assert(err.error.code === 'ALREADY_SUBMITTED', 'ALREADY_SUBMITTED');
  const { data: again } = await api('POST', '/api/sessions', { ...S2, body: { scheduleId: schedule.id }, expect: 409 });
  assert(again.error.code === 'ATTEMPT_SUBMITTED', 'cannot restart a submitted attempt');
});

await r.step('auto-grading scores objective questions; short answer pending manual', async () => {
  const g = await poll(async () => (await api('GET', `/api/grading/attempts/${attempt.id}`, T)).data.grading, { what: 'grading' });
  assert(g.autoScore === 3 && g.autoMax === 3 && g.manualPending === 1 && g.maxScore === 6, `auto 3/3, 1 manual (got ${JSON.stringify(g)})`);
});

await r.step('deadline passes → server auto-submits saved answers; late save rejected', async () => {
  const now = Date.now();
  const { data: sch } = await api('POST', '/api/schedules', {
    ...T,
    body: { examId: exam.id, startAt: new Date(now - 1000).toISOString(), endAt: new Date(now + 4000).toISOString() },
    expect: 201,
  });
  const { data } = await api('POST', '/api/sessions', { ...S2, body: { scheduleId: sch.schedule.id }, expect: 201 });
  const id = data.attempt.id;
  await api('PUT', `/api/submissions/${id}/answers/${qTf.id}`, { ...S2, body: { answer: false } });
  await sleep(Date.parse(data.attempt.deadline) - Date.now() + 6000); // past deadline + 5s grace
  const { data: late } = await api('PUT', `/api/submissions/${id}/answers/${qTf.id}`, { ...S2, body: { answer: true }, expect: 409 });
  assert(['DEADLINE_PASSED', 'ALREADY_SUBMITTED'].includes(late.error.code), 'late save rejected');
  const sub = await poll(
    async () => {
      const { data: d } = await api('GET', `/api/submissions/${id}`, S2);
      return d.submission.status === 'submitted' && d;
    },
    { what: 'auto-submit', timeoutMs: 20000 },
  );
  assert(sub.submission.submitReason === 'deadline' && sub.answers.find((a) => a.questionId === qTf.id).answer === false, 'saved answer kept');
  const g = await poll(async () => (await api('GET', `/api/grading/attempts/${id}`, T)).data.grading, { what: 'grading' });
  assert(g.autoScore === 0, 'wrong TF + unanswered MCQ = 0');
});

// ---------------------------------------------------------------- manual grading, results, notifications, analytics
const item = await r.step('short answer appears in the teacher manual-grading queue', async () => {
  await api('GET', '/api/manual-grading/items', { ...S2, expect: 403 });
  return poll(async () => {
    const { data } = await api('GET', `/api/manual-grading/items?examId=${exam.id}&status=pending`, T);
    return data.items.find((i) => i.attemptId === attempt.id);
  }, { what: 'manual item' });
});

await r.step('teacher grades it → result compiled (6/6, passed)', async () => {
  await api('POST', `/api/manual-grading/items/${item.id}/grade`, { ...T, body: { score: 99 }, expect: 400 });
  const { data } = await api('POST', `/api/manual-grading/items/${item.id}/grade`, { ...T, body: { score: 3, feedback: 'Correct' } });
  assert(data.attemptComplete, 'attempt complete');
  const res = await poll(async () => {
    const { data: d } = await api('GET', `/api/results/exams/${exam.id}`, T);
    return d.results.find((x) => x.attemptId === attempt.id && x.status === 'graded') && d;
  }, { what: 'graded result' });
  const mine = res.results.find((x) => x.attemptId === attempt.id);
  assert(mine.totalScore === 6 && mine.maxScore === 6 && mine.passed === true, `6/6 passed (got ${JSON.stringify(mine)})`);
  assert(mine.studentName === 'Smoke Student 2', 'student name');
});

await r.step('students cannot see unpublished results', async () => {
  const { data } = await api('GET', '/api/results/mine', S2);
  assert(!data.results.some((x) => x.attemptId === attempt.id), 'not visible yet');
  await api('GET', `/api/results/attempts/${attempt.id}`, { ...S2, expect: 404 });
});

await r.step('teacher publishes: graded results go out, still-grading ones stay', async () => {
  const { data } = await api('POST', `/api/results/exams/${exam.id}/publish`, T);
  assert(data.published === 1 && data.pending === 1, `published 1 / pending 1 (got ${JSON.stringify(data)})`);
});

await r.step('student sees the result with per-question feedback', async () => {
  const { data } = await api('GET', `/api/results/attempts/${attempt.id}`, S2);
  assert(data.result.status === 'published' && data.result.percent === 100, 'published 100%');
  assert(data.result.items.find((i) => i.questionId === qShort.id)?.feedback === 'Correct', 'feedback shown');
  const mine = await api('GET', '/api/results/mine', S2);
  assert(mine.data.results.length >= 1, 'listed in /mine');
});

await r.step('in-app notifications for student and teacher', async () => {
  const studentTypes = await poll(async () => {
    const { data } = await api('GET', '/api/notifications/mine', S2);
    const t = new Set(data.notifications.map((n) => n.type));
    return t.has('result.published') && t.has('exam.scheduled') && t;
  }, { what: 'student notifications' });
  assert(studentTypes.size >= 2, 'student notified');
  const { data } = await api('GET', '/api/notifications/mine', T);
  const t = new Set(data.notifications.map((n) => n.type));
  for (const k of ['grading.manual_required', 'result.compiled', 'proctoring.flagged']) assert(t.has(k), `teacher got ${k}`);
  const read = await api('POST', '/api/notifications/read-all', S2);
  assert(read.data.marked >= 2, 'marked read');
  const after = await api('GET', '/api/notifications/mine?unread=true', S2);
  assert(after.data.unreadCount === 0, 'no unread left');
});

await r.step('analytics: exam statistics and question difficulty', async () => {
  const s = await poll(async () => {
    const { data } = await api('GET', `/api/analytics/exams/${exam.id}/stats`, T);
    return data.stats.submissions === 2 && data.stats.graded >= 1 && data.stats;
  }, { what: 'analytics facts' });
  assert(s.autoSubmitted === 1 && s.flaggedAttempts === 1 && s.questions.length === 3, `stats ${JSON.stringify(s)}`);
  assert(s.passRate === 100 && s.max === 6, 'pass rate / max');
});

await r.step('admin reads the audit log; teachers cannot', async () => {
  await api('GET', '/api/analytics/audit', { ...T, expect: 403 });
  const { data } = await api('GET', '/api/analytics/audit?service=auth-service&action=login&limit=5', { token: admin.accessToken });
  assert(data.total > 0, 'login audit entries');
  // Trace ids exist only where tracing is on (Compose + Jaeger; on Kubernetes from Phase 3). smoke-k8s.sh sets EXPECT_TRACES=false.
  if (process.env.EXPECT_TRACES !== 'false') assert(data.entries[0].traceId, 'audit entries carry trace ids');
  const { data: o } = await api('GET', '/api/analytics/overview', { token: admin.accessToken });
  assert(o.overview.auditByService.length >= 8, `audit events from many services (got ${o.overview.auditByService.length})`);
});

r.done();
