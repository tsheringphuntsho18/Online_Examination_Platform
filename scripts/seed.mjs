#!/usr/bin/env node
// Seed demo data through the gateway (idempotent: safe to run again).
// Creates: 2 teachers, 10 students, course DSO202 with enrolments, 10 mixed questions,
// a published exam, and an exam window that is open now. Prints the credentials.
import { api, login, waitForStack, ApiError } from './lib/api.mjs';

const ADMIN = { email: process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@rub.edu.bt', password: process.env.BOOTSTRAP_ADMIN_PASSWORD || 'Admin#12345' };
const TEACHER_PW = 'Teacher#123';
const STUDENT_PW = 'Student#123';
const COURSE_CODE = 'DSO202';
const EXAM_TITLE = 'DSO202 Kubernetes Quiz';

const teachersSpec = [
  { email: 'teacher1@rub.edu.bt', fullName: 'Tandin Om' },
  { email: 'teacher2@rub.edu.bt', fullName: 'Sonam Dorji' },
];
const studentsSpec = Array.from({ length: 10 }, (_, i) => ({
  email: `student${String(i + 1).padStart(2, '0')}@rub.edu.bt`,
  fullName: `Student ${String(i + 1).padStart(2, '0')}`,
}));

const QUESTIONS = [
  { type: 'mcq', text: 'Which Kubernetes object keeps a set of identical pods running?', options: [['a', 'ConfigMap'], ['b', 'Deployment'], ['c', 'Secret'], ['d', 'Namespace']], correctAnswer: 'b', marks: 2 },
  { type: 'mcq', text: 'Which tool continuously syncs a cluster with a Git repository?', options: [['a', 'Helm'], ['b', 'kubectl'], ['c', 'ArgoCD'], ['d', 'k6']], correctAnswer: 'c', marks: 2 },
  { type: 'mcq', text: 'Which Prometheus metric type only goes up?', options: [['a', 'Gauge'], ['b', 'Histogram'], ['c', 'Counter'], ['d', 'Summary']], correctAnswer: 'c', marks: 2 },
  { type: 'mcq', text: 'Which header carries W3C trace context?', options: [['a', 'traceparent'], ['b', 'x-trace'], ['c', 'b3'], ['d', 'span-id']], correctAnswer: 'a', marks: 2 },
  { type: 'true_false', text: 'A readiness probe failure restarts the container.', correctAnswer: false, marks: 1 },
  { type: 'true_false', text: 'An HPA can scale on custom metrics via the Prometheus Adapter.', correctAnswer: true, marks: 1 },
  { type: 'true_false', text: 'Loki indexes the full text of every log line.', correctAnswer: false, marks: 1 },
  { type: 'short_answer', text: 'Explain the difference between liveness and readiness probes.', correctAnswer: 'Liveness failure restarts the container; readiness failure removes the pod from Service endpoints.', marks: 4 },
  { type: 'short_answer', text: 'Why must exam services be stateless to scale horizontally?', correctAnswer: 'Any replica must be able to serve any request; state lives in Redis/Postgres.', marks: 4 },
  { type: 'short_answer', text: 'What does a PodDisruptionBudget protect against?', correctAnswer: 'Voluntary disruptions (drains, upgrades) removing too many replicas at once.', marks: 3 },
];

async function ensureUser(adminToken, { email, fullName }, role, password) {
  try {
    await api('POST', '/api/auth/users', { token: adminToken, body: { email, password, fullName, role }, expect: 201 });
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 409)) throw err;
  }
  return login(email, password);
}

console.log('Seeding through the gateway...');
const admin = await waitForStack(ADMIN);
const teachers = [];
for (const t of teachersSpec) teachers.push(await ensureUser(admin.accessToken, t, 'teacher', TEACHER_PW));
const students = [];
for (const s of studentsSpec) students.push(await ensureUser(admin.accessToken, s, 'student', STUDENT_PW));
const T = { token: teachers[0].accessToken };
console.log(`  users: ${teachers.length} teachers, ${students.length} students`);

// Course + enrolments
let course = (await api('GET', '/api/courses', T)).data.courses.find((c) => c.code === COURSE_CODE);
if (!course) {
  course = (await api('POST', '/api/courses', { ...T, body: { code: COURSE_CODE, title: 'Scaling, Orchestration, Monitoring & Observability' }, expect: 201 })).data.course;
  await api('POST', `/api/courses/${course.id}/modules`, { ...T, body: { title: 'Kubernetes & GitOps' }, expect: 201 });
  await api('POST', `/api/courses/${course.id}/modules`, { ...T, body: { title: 'Observability & Autoscaling' }, expect: 201 });
}
await api('POST', `/api/courses/${course.id}/enrolments`, { ...T, body: { studentIds: students.map((s) => s.user.id) }, expect: 201 });
console.log(`  course ${COURSE_CODE} (${course.id}) with ${students.length} enrolments`);

// Exam (create questions only the first time)
let exam = (await api('GET', `/api/exams?courseId=${course.id}`, T)).data.exams.find((e) => e.title === EXAM_TITLE);
if (!exam) {
  const ids = [];
  for (const q of QUESTIONS) {
    const body = { ...q, courseId: course.id, category: 'DSO202', options: (q.options || []).map(([id, text]) => ({ id, text })) };
    ids.push((await api('POST', '/api/questions', { ...T, body, expect: 201 })).data.question.id);
  }
  exam = (await api('POST', '/api/exams', {
    ...T,
    body: { courseId: course.id, title: EXAM_TITLE, description: 'Seeded demo exam', durationMinutes: 30, passMarkPercent: 50, questions: ids.map((questionId) => ({ questionId })) },
    expect: 201,
  })).data.exam;
  await api('POST', `/api/exams/${exam.id}/publish`, T);
}
console.log(`  exam "${EXAM_TITLE}" (${exam.id}), ${QUESTIONS.length} questions, 30 min`);

// A window that is open now (reuse one that is still open)
const { schedules } = (await api('GET', `/api/schedules?examId=${exam.id}`, T)).data;
let window = schedules.find((s) => s.state === 'open' && Date.parse(s.endAt) - Date.now() > 45 * 60e3);
if (!window) {
  const now = Date.now();
  window = (await api('POST', '/api/schedules', {
    ...T,
    body: { examId: exam.id, startAt: new Date(now - 60e3).toISOString(), endAt: new Date(now + 3 * 3600e3).toISOString() },
    expect: 201,
  })).data.schedule;
}
console.log(`  window open ${window.startAt} → ${window.endAt}`);

console.log(`
Logins (password):
  admin     ${ADMIN.email} (${ADMIN.password})
  teachers  ${teachersSpec.map((t) => t.email).join(', ')} (${TEACHER_PW})
  students  student01@rub.edu.bt … student10@rub.edu.bt (${STUDENT_PW})
`);
