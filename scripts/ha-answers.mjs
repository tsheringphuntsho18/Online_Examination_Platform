#!/usr/bin/env node
// Phase 4 HA check: students keep autosaving during a disruption (ACTION: a shell command, e.g. a rollout restart
// or a node drain), then every answer the API acknowledged is compared with what the server has stored.
//   ACTION="kubectl -n exam-app rollout restart deploy/answer-submission-service" node scripts/ha-answers.mjs
// Each student writes unique values ("s3-q2-#41") one save at a time; a failed save is retried with backoff, like
// the frontend. Pass = no acknowledged answer lost, and no save failed for good.
// Env: STUDENTS (10), SAVE_MS (250 ms between saves per student), ACTION_AT (10 s), AFTER (20 s after ACTION ends).
import { spawn } from 'node:child_process';
import { api, login, waitForStack, runner, assert, sleep } from './lib/api.mjs';

const STUDENTS = Number(process.env.STUDENTS || 10);
const QUESTIONS = 5;
const SAVE_MS = Number(process.env.SAVE_MS || 250);
const ACTION = process.env.ACTION || '';
const ACTION_AT = Number(process.env.ACTION_AT || 10) * 1000;
const AFTER = Number(process.env.AFTER || 20) * 1000;
const ADMIN = { email: process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@rub.edu.bt', password: process.env.BOOTSTRAP_ADMIN_PASSWORD || 'Admin#12345' };
const PASSWORD = 'Ha#123456';
const run = Date.now().toString(36);

const r = runner(`HA answers check: ${STUDENTS} students autosaving${ACTION ? ` during: ${ACTION}` : ''}`);
const admin = await r.step('admin logs in', () => waitForStack(ADMIN));
const T = await r.step('throwaway teacher', async () => {
  const email = `ha.teacher.${run}@rub.edu.bt`;
  await api('POST', '/api/auth/users', { token: admin.accessToken, body: { email, password: PASSWORD, fullName: 'HA Teacher', role: 'teacher' }, expect: 201 });
  return { token: (await login(email, PASSWORD)).accessToken };
});
const students = await r.step(`${STUDENTS} students register`, async () => {
  const out = [];
  for (let i = 0; i < STUDENTS; i++) {
    out.push((await api('POST', '/api/auth/register', { body: { email: `ha.s${i}.${run}@rub.edu.bt`, password: PASSWORD, fullName: `HA Student ${i + 1}` }, expect: 201 })).data);
  }
  return out;
});
const { questions, schedule } = await r.step('course, short-answer exam (15 min), open window', async () => {
  const { data: c } = await api('POST', '/api/courses', { ...T, body: { code: `HA${run.slice(-6)}`, title: 'HA test' }, expect: 201 });
  await api('POST', `/api/courses/${c.course.id}/enrolments`, { ...T, body: { studentIds: students.map((s) => s.user.id) }, expect: 201 });
  const qs = [];
  for (let i = 0; i < QUESTIONS; i++) {
    qs.push((await api('POST', '/api/questions', { ...T, body: { courseId: c.course.id, type: 'short_answer', text: `HA question ${i + 1}`, correctAnswer: 'x', marks: 1 }, expect: 201 })).data.question);
  }
  const { data: e } = await api('POST', '/api/exams', { ...T, body: { courseId: c.course.id, title: `HA exam ${run}`, durationMinutes: 15, passMarkPercent: 50, questions: qs.map((q) => ({ questionId: q.id })) }, expect: 201 });
  await api('POST', `/api/exams/${e.exam.id}/publish`, T);
  const now = Date.now();
  const { data: s } = await api('POST', '/api/schedules', { ...T, body: { examId: e.exam.id, startAt: new Date(now - 60e3).toISOString(), endAt: new Date(now + 3600e3).toISOString() }, expect: 201 });
  return { questions: qs, schedule: s.schedule };
});
const attempts = await r.step('every student starts the exam', async () =>
  Promise.all(students.map(async (s) => ({ token: s.accessToken, id: (await api('POST', '/api/sessions', { token: s.accessToken, body: { scheduleId: schedule.id }, expect: 201 })).data.attempt.id }))),
);

// ---- autosave loop with acknowledgement tracking
const acked = attempts.map(() => ({})); // per attempt: questionId → last acknowledged value
const stats = { saves: 0, transientErrors: 0, failed: 0, maxRetryMs: 0, codes: {} };
let stop = false;
async function saveWithRetry(a, qid, value) {
  const started = Date.now();
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await api('PUT', `/api/submissions/${a.id}/answers/${qid}`, { token: a.token, body: { answer: value } });
      if (attempt > 0) stats.maxRetryMs = Math.max(stats.maxRetryMs, Date.now() - started);
      return true;
    } catch (err) {
      stats.transientErrors++;
      const k = err.status || err.cause?.code || err.code || 'network';
      stats.codes[k] = (stats.codes[k] || 0) + 1;
      await sleep(Math.min(250 * 2 ** attempt, 8000)); // 250 ms, 500 ms, 1 s … like the exam page
    }
  }
  stats.failed++;
  return false;
}
const writers = attempts.map(async (a, si) => {
  let seq = 0;
  while (!stop) {
    const q = questions[seq % QUESTIONS];
    const value = `s${si}-q${seq % QUESTIONS}-#${seq}`;
    if (await saveWithRetry(a, q.id, value)) {
      acked[si][q.id] = value;
      stats.saves++;
    }
    seq++;
    await sleep(SAVE_MS);
  }
});

const t0 = Date.now();
const progress = setInterval(() => console.log(`      t+${Math.round((Date.now() - t0) / 1000)}s  ${stats.saves} saves acknowledged, ${stats.transientErrors} retried, ${stats.failed} failed`), 10000);
await sleep(ACTION ? ACTION_AT : AFTER);
if (ACTION) {
  await r.step(`disruption: ${ACTION}`, () => new Promise((resolve, reject) => {
    const p = spawn('bash', ['-c', ACTION], { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`action exited with ${code}`))));
  }));
  await sleep(AFTER);
}
stop = true;
await Promise.all(writers);
clearInterval(progress);

await r.step(`every acknowledged answer is stored (${stats.saves} saves, ${stats.transientErrors} retried, ${stats.failed} failed)`, async () => {
  let lost = 0;
  for (const [si, a] of attempts.entries()) {
    const { data } = await api('GET', `/api/submissions/${a.id}`, { token: a.token });
    const stored = Object.fromEntries(data.answers.map((x) => [x.questionId, x.answer]));
    for (const [qid, value] of Object.entries(acked[si])) if (stored[qid] !== value) lost++;
  }
  console.log(`      retried errors by cause: ${JSON.stringify(stats.codes)}; longest recovery ${stats.maxRetryMs} ms`);
  assert(lost === 0, `${lost} acknowledged answers missing`);
  assert(stats.failed === 0, `${stats.failed} saves failed even after retries`);
});
r.done();
