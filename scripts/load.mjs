#!/usr/bin/env node
// Small load generator for the Phase 3 HPAs (through the gateway / ingress, like a real exam).
//
//   node scripts/load.mjs                         # 300 active exam attempts → exam-session scales up (target 100/pod)
//   SAVES_PER_SEC=150 SAVE_SECONDS=240 node scripts/load.mjs   # + autosaves → answer-submission scales (50/s/pod)
//   SUBMIT=true node scripts/load.mjs             # + submit every attempt at once → grading.queue burst → auto-grading
//
// Attempts = STUDENTS × WINDOWS: every throwaway student starts one attempt in each of WINDOWS parallel exam
// windows (keeps registrations under the gateway's auth rate limit). Attempts expire after DURATION_MIN, so
// exam_active_sessions falls back to 0 on its own and the HPA scales down ~2 min later.
// GATEWAY_URL defaults to http://localhost:8080; scripts/load-k8s.sh points it at http://exam.local.
import { api, login, waitForStack, runner, assert, sleep } from './lib/api.mjs';

const env = (k, d) => (process.env[k] === undefined ? d : process.env[k]);
const STUDENTS = Number(env('STUDENTS', 30));
const WINDOWS = Number(env('WINDOWS', 10));
const DURATION_MIN = Number(env('DURATION_MIN', 6));
const SAVES_PER_SEC = Number(env('SAVES_PER_SEC', 0));
const SAVE_SECONDS = Number(env('SAVE_SECONDS', 180));
const SUBMIT = env('SUBMIT', 'false') === 'true';
const QUESTIONS = Number(env('QUESTIONS', 10));
const ADMIN_EMAIL = env('BOOTSTRAP_ADMIN_EMAIL', 'admin@rub.edu.bt');
const ADMIN_PASSWORD = env('BOOTSTRAP_ADMIN_PASSWORD', 'Admin#12345');
const PASSWORD = 'Load#12345';
const run = Date.now().toString(36);

/** Run fn over items with at most `n` in flight. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  }));
  return out;
}

const r = runner(`Load: ${STUDENTS} students × ${WINDOWS} windows = ${STUDENTS * WINDOWS} attempts`);
const admin = await r.step('admin logs in', () => waitForStack({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }));

const teacher = await r.step('throwaway teacher', async () => {
  const email = `load.teacher.${run}@rub.edu.bt`;
  await api('POST', '/api/auth/users', {
    token: admin.accessToken, body: { email, password: PASSWORD, fullName: 'Load Teacher', role: 'teacher' }, expect: 201,
  });
  return login(email, PASSWORD);
});
const T = { token: teacher.accessToken };

const students = await r.step(`${STUDENTS} throwaway students register`, () =>
  pool([...Array(STUDENTS).keys()], 5, async (i) => (await api('POST', '/api/auth/register', {
    body: { email: `load.s${i}.${run}@rub.edu.bt`, password: PASSWORD, fullName: `Load Student ${i + 1}` }, expect: 201,
  })).data),
);

const { course, questions } = await r.step(`course with ${QUESTIONS} questions, students enrolled`, async () => {
  const { data: c } = await api('POST', '/api/courses', { ...T, body: { code: `LD${run.slice(-6)}`, title: 'Load test' }, expect: 201 });
  await api('POST', `/api/courses/${c.course.id}/enrolments`, { ...T, body: { studentIds: students.map((s) => s.user.id) }, expect: 201 });
  const qs = await pool([...Array(QUESTIONS).keys()], 5, async (i) => (await api('POST', '/api/questions', {
    ...T,
    body: { courseId: c.course.id, type: 'mcq', text: `Load question ${i + 1}`, marks: 1, correctAnswer: 'a',
      options: [{ id: 'a', text: 'right' }, { id: 'b', text: 'wrong' }, { id: 'c', text: 'also wrong' }] },
    expect: 201,
  })).data.question);
  return { course: c.course, questions: qs };
});

const schedules = await r.step(`exam published, ${WINDOWS} parallel windows open now`, async () => {
  const { data } = await api('POST', '/api/exams', {
    ...T,
    body: { courseId: course.id, title: `Load exam ${run}`, durationMinutes: DURATION_MIN, passMarkPercent: 50,
      questions: questions.map((q) => ({ questionId: q.id })) },
    expect: 201,
  });
  await api('POST', `/api/exams/${data.exam.id}/publish`, T);
  const now = Date.now();
  return pool([...Array(WINDOWS).keys()], 5, async () => (await api('POST', '/api/schedules', {
    ...T,
    body: { examId: data.exam.id, startAt: new Date(now - 60e3).toISOString(), endAt: new Date(now + 2 * 3600e3).toISOString() },
    expect: 201,
  })).data.schedule);
});

const attempts = await r.step('every student starts an attempt in every window', async () => {
  const pairs = schedules.flatMap((sch) => students.map((s) => ({ sch, s })));
  const res = await pool(pairs, 20, async ({ sch, s }) => {
    const { data } = await api('POST', '/api/sessions', { token: s.accessToken, body: { scheduleId: sch.id }, expect: 201 });
    return { id: data.attempt.id, token: s.accessToken };
  });
  assert(res.length === STUDENTS * WINDOWS, 'all attempts started');
  console.log(`      ${res.length} attempts active for ${DURATION_MIN} min (deadline ${new Date(Date.now() + DURATION_MIN * 60e3).toISOString()})`);
  return res;
});

if (SAVES_PER_SEC > 0) {
  await r.step(`autosave at ~${SAVES_PER_SEC}/s for ${SAVE_SECONDS}s`, async () => {
    const until = Date.now() + SAVE_SECONDS * 1000;
    let sent = 0, failed = 0, n = 0;
    const tick = 100; // ms
    const perTick = SAVES_PER_SEC / (1000 / tick);
    let carry = 0;
    const inflight = new Set();
    const progress = setInterval(() => console.log(`      ${sent} saved, ${failed} failed, ${inflight.size} in flight`), 15000);
    while (Date.now() < until) {
      carry += perTick;
      for (; carry >= 1; carry--) {
        const a = attempts[n++ % attempts.length];
        const q = questions[n % questions.length];
        const p = api('PUT', `/api/submissions/${a.id}/answers/${q.id}`, { token: a.token, body: { answer: n % 2 ? 'a' : 'b' } })
          .then(() => sent++, () => failed++)
          .finally(() => inflight.delete(p));
        inflight.add(p);
      }
      await sleep(tick);
    }
    clearInterval(progress);
    await Promise.all(inflight);
    console.log(`      ${sent} saves (${(sent / SAVE_SECONDS).toFixed(0)}/s), ${failed} failed`);
  });
}

if (SUBMIT) {
  await r.step(`submit all ${attempts.length} attempts at once (grading.queue burst)`, async () => {
    await pool(attempts, 30, (a) => api('POST', `/api/submissions/${a.id}/submit`, { token: a.token, expect: [200, 202] }));
  });
}

r.done();
