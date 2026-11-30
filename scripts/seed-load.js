#!/usr/bin/env node
// Phase 5 load-test data, re-runnable. Creates (once) a teacher, 500 students load.s001…load.s500@rub.edu.bt,
// the course LOAD500 with all of them enrolled, and a published 20-question mixed exam; then (every run) a NEW
// exam window opening at --open-at. Writes load-tests/.seed.json for the k6 job.
//
//   node scripts/seed-load.js --open-at now --window 30 --duration 8 [--students 500]
//   --open-at   ISO time or "now" / "+2m"   (when the window opens)
//   --window    minutes the window stays open (default 30)
//   --duration  exam duration in minutes per attempt (default 8: 1 min start surge + steady + 2 min deadline surge)
// GATEWAY_URL / admin password as in scripts/lib/k8s-env.sh (scripts/seed-load-k8s.sh sets them).
import fs from 'node:fs';
import { api, login, waitForStack, runner, assert } from './lib/api.mjs';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((a) => a.trim().split(/\s+/)));
const STUDENTS = Number(args.students || 500);
const WINDOW_MIN = Number(args.window || 30);
const DURATION_MIN = Number(args.duration || 8);
const openArg = args['open-at'] || 'now';
const openAt = openArg === 'now' ? new Date(Date.now() - 30e3)
  : openArg.startsWith('+') ? new Date(Date.now() + Number(openArg.slice(1, -1)) * (openArg.endsWith('h') ? 3600e3 : 60e3))
  : new Date(openArg);
assert(!Number.isNaN(openAt.getTime()), `bad --open-at ${openArg}`);

export const STUDENT_PASSWORD = 'Load#12345';
const TEACHER = { email: 'load.teacher@rub.edu.bt', password: 'LoadTeacher#123', fullName: 'Load Test Teacher' };
const COURSE = { code: 'LOAD500', title: 'Load test — 500 students' };
const EXAM_TITLE = 'Load test exam (20 questions)';
const email = (i) => `load.s${String(i).padStart(3, '0')}@rub.edu.bt`;

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

const r = runner(`Seed load-test data: ${STUDENTS} students, window opens ${openAt.toISOString()} for ${WINDOW_MIN} min, attempts ${DURATION_MIN} min`);
const admin = await r.step('admin logs in', () => waitForStack({ email: process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@rub.edu.bt', password: process.env.BOOTSTRAP_ADMIN_PASSWORD || 'Admin#12345' }));
const A = { token: admin.accessToken };

const T = await r.step('teacher load.teacher@rub.edu.bt (create once)', async () => {
  await api('POST', '/api/auth/users', { ...A, body: { ...TEACHER, role: 'teacher' }, expect: [201, 409] });
  return { token: (await login(TEACHER.email, TEACHER.password)).accessToken };
});

const studentIds = await r.step(`${STUDENTS} students (create missing, admin API)`, async () => {
  // existing load students, paged (search matches the email)
  const known = new Map();
  for (let offset = 0; ; offset += 200) {
    const { data } = await api('GET', `/api/users?role=student&search=load.s&limit=200&offset=${offset}`, A);
    for (const u of data.users) known.set(u.email, u.id);
    if (data.users.length < 200) break;
  }
  const missing = [...Array(STUDENTS).keys()].map((i) => email(i + 1)).filter((e) => !known.has(e));
  let created = 0;
  await pool(missing, 8, async (e) => {
    const { status, data } = await api('POST', '/api/auth/users', { ...A, body: { email: e, password: STUDENT_PASSWORD, fullName: `Load Student ${e.slice(6, 9)}`, role: 'student' }, expect: [201, 409] });
    if (status === 201) { known.set(e, data.user.id); created++; }
  });
  console.log(`      ${created} created, ${STUDENTS - missing.length} already existed`);
  const ids = [...Array(STUDENTS).keys()].map((i) => known.get(email(i + 1)));
  assert(ids.every(Boolean), 'every student has an id');
  return ids;
});

const course = await r.step(`course ${COURSE.code}, all students enrolled`, async () => {
  const { data } = await api('GET', '/api/courses', T);
  let c = data.courses.find((x) => x.code === COURSE.code);
  if (!c) c = (await api('POST', '/api/courses', { ...T, body: COURSE, expect: 201 })).data.course;
  await api('POST', `/api/courses/${c.id}/enrolments`, { ...T, body: { studentIds }, expect: [200, 201] });
  return c;
});

const exam = await r.step(`exam "${EXAM_TITLE}": 14 MCQ + 4 true/false + 2 short answer (create once)`, async () => {
  const { data } = await api('GET', `/api/exams?courseId=${course.id}`, T);
  const existing = (data.exams || []).find((e) => e.title === EXAM_TITLE && e.status === 'published' && e.durationMinutes === DURATION_MIN);
  if (existing) return existing;
  const mk = (body) => api('POST', '/api/questions', { ...T, body: { courseId: course.id, ...body }, expect: 201 }).then((x) => x.data.question);
  const qs = [];
  for (let i = 1; i <= 14; i++) qs.push(await mk({ type: 'mcq', text: `Load MCQ ${i}: pick option b`, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }, { id: 'd', text: 'D' }], correctAnswer: 'b', marks: 1 }));
  for (let i = 1; i <= 4; i++) qs.push(await mk({ type: 'true_false', text: `Load true/false ${i}: Kubernetes schedules pods`, correctAnswer: true, marks: 1 }));
  for (let i = 1; i <= 2; i++) qs.push(await mk({ type: 'short_answer', text: `Load short answer ${i}: what does HPA stand for?`, correctAnswer: 'Horizontal Pod Autoscaler', marks: 2 }));
  const { data: e } = await api('POST', '/api/exams', { ...T, body: { courseId: course.id, title: EXAM_TITLE, durationMinutes: DURATION_MIN, passMarkPercent: 50, questions: qs.map((q) => ({ questionId: q.id })) }, expect: 201 });
  await api('POST', `/api/exams/${e.exam.id}/publish`, T);
  return e.exam;
});

const schedule = await r.step(`new exam window ${openAt.toISOString()} → +${WINDOW_MIN} min`, async () => {
  const endAt = new Date(openAt.getTime() + WINDOW_MIN * 60e3);
  return (await api('POST', '/api/schedules', { ...T, body: { examId: exam.id, startAt: openAt.toISOString(), endAt: endAt.toISOString() }, expect: 201 })).data.schedule;
});

const out = { scheduleId: schedule.id, examId: exam.id, courseId: course.id, examTitle: EXAM_TITLE, students: STUDENTS, password: STUDENT_PASSWORD,
  emailPattern: 'load.s%03d@rub.edu.bt', opensAt: schedule.startAt, closesAt: schedule.endAt, durationMinutes: DURATION_MIN, createdAt: new Date().toISOString() };
fs.mkdirSync('load-tests', { recursive: true });
fs.writeFileSync('load-tests/.seed.json', JSON.stringify(out, null, 2) + '\n');
console.log(`      wrote load-tests/.seed.json (schedule ${schedule.id})`);
r.done();
