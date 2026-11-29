#!/usr/bin/env node
// Resilience check: kill exam-session + answer-submission containers mid-exam and verify the
// student resumes the SAME attempt with saved answers and the remaining time. Requires `make seed`.
import { execSync } from 'node:child_process';
import { api, login, runner, assert, poll, sleep } from './lib/api.mjs';

const ADMIN = { email: process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@rub.edu.bt', password: process.env.BOOTSTRAP_ADMIN_PASSWORD || 'Admin#12345' };
const run = Date.now().toString(36);
const r = runner('Resilience: restart exam-session + answer-submission during an exam');

const admin = await login(ADMIN.email, ADMIN.password);
const teacher = await login('teacher1@rub.edu.bt', 'Teacher#123');
const T = { token: teacher.accessToken };

const { exam, course } = await r.step('find seeded course + exam', async () => {
  const course = (await api('GET', '/api/courses', T)).data.courses.find((c) => c.code === 'DSO202');
  const exam = (await api('GET', `/api/exams?courseId=${course.id}`, T)).data.exams.find((e) => e.status === 'published');
  assert(course && exam, 'run `make seed` first');
  return { exam, course };
});

const S = await r.step('fresh student enrolled + new open window', async () => {
  const email = `resilience.${run}@rub.edu.bt`;
  const { data } = await api('POST', '/api/auth/users', { token: admin.accessToken, body: { email, password: 'Student#123', fullName: 'Resilience Student', role: 'student' }, expect: 201 });
  await api('POST', `/api/courses/${course.id}/enrolments`, { ...T, body: { studentIds: [data.user.id] }, expect: 201 });
  const now = Date.now();
  const { data: s } = await api('POST', '/api/schedules', { ...T, body: { examId: exam.id, startAt: new Date(now - 1000).toISOString(), endAt: new Date(now + 3600e3).toISOString() }, expect: 201 });
  return { token: (await login(email, 'Student#123')).accessToken, scheduleId: s.schedule.id };
});

const before = await r.step('start exam and autosave two answers', async () => {
  const { data } = await api('POST', '/api/sessions', { token: S.token, body: { scheduleId: S.scheduleId }, expect: 201 });
  const [q1, q2] = data.questions;
  await api('PUT', `/api/submissions/${data.attempt.id}/answers/${q1.id}`, { token: S.token, body: { answer: q1.options?.[0]?.id ?? true } });
  await api('PUT', `/api/submissions/${data.attempt.id}/answers/${q2.id}`, { token: S.token, body: { answer: q2.options?.[1]?.id ?? false } });
  return data;
});

await r.step('kill -9 both containers, start them again', async () => {
  execSync('docker compose kill -s SIGKILL exam-session-service answer-submission-service', { stdio: 'ignore' });
  await sleep(1000);
  execSync('docker compose up -d exam-session-service answer-submission-service', { stdio: 'ignore' });
});

await r.step('student resumes the same attempt with answers and less (but not reset) time', async () => {
  const resumed = await poll(async () => (await api('POST', '/api/sessions', { token: S.token, body: { scheduleId: S.scheduleId } })).data, { what: 'session service', timeoutMs: 60000 });
  assert(resumed.resumed && resumed.attempt.id === before.attempt.id, 'same attempt id');
  assert(resumed.attempt.deadline === before.attempt.deadline, 'deadline unchanged (timer not reset)');
  assert(resumed.attempt.remainingSeconds <= before.attempt.remainingSeconds, 'remaining time did not grow');
  const { data } = await poll(() => api('GET', `/api/submissions/${before.attempt.id}`, { token: S.token }), { what: 'submission service', timeoutMs: 60000 });
  assert(data.answers.length === 2, `2 saved answers survived (got ${data.answers.length})`);
});

await r.step('student keeps working and submits; attempt is graded', async () => {
  const q3 = before.questions[2];
  await api('PUT', `/api/submissions/${before.attempt.id}/answers/${q3.id}`, { token: S.token, body: { answer: q3.options?.[0]?.id ?? 'answer' } });
  await api('POST', `/api/submissions/${before.attempt.id}/submit`, { token: S.token, expect: 202 });
  await poll(async () => (await api('GET', `/api/grading/attempts/${before.attempt.id}`, T)).data.grading, { what: 'grading' });
});

r.done();
