// k6 — one realistic exam per virtual student (Phase 5). Runs in-cluster as a Kubernetes Job (scripts/k6-run.sh),
// through the Ingress like a browser: https://exam.local → ingress-nginx → api-gateway → services.
//
// Journey per VU (student load.sNNN): login → list my exams → start session (questions) → reload the attempt →
// autosave one answer every ~10 s with think time → 3 proctoring events → final submit → poll submission + results.
// The three phases of a real exam come from the timing, and every request is tagged with phase + name:
//   start    exam-start surge: all VUs log in and start within START_SECONDS (ramping-vus, 0 → VUS)
//   steady   continuous autosaves
//   deadline ~90 % of students submit in the last 2 minutes before their own deadline (the rest earlier)
// Env: VUS, START_SECONDS (60), SAVE_EVERY (10), TESTID. Seed data: /config/seed.json (scripts/seed-load.js).
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import exec from 'k6/execution';

const SEED = JSON.parse(open('/config/seed.json'));
const BASE = __ENV.BASE_URL || 'https://exam.local';
const VUS = Number(__ENV.VUS || 100);
const START_S = Number(__ENV.START_SECONDS || 60);
const SAVE_EVERY = Number(__ENV.SAVE_EVERY || 10);
const EXAM_S = SEED.durationMinutes * 60;

export const submitsOk = new Counter('submits_ok');
export const submitsFailed = new Counter('submits_failed');
export const savesOk = new Counter('autosaves_ok');
export const journeyFailed = new Counter('journeys_failed');
export const timeToStart = new Trend('time_to_start', true); // login → questions on screen

export const options = {
  insecureSkipTLSVerify: true, // the cluster's local CA (docs/security.md); TLS is still used end to end
  discardResponseBodies: false,
  scenarios: {
    students: {
      executor: 'ramping-vus',
      startVUs: 0,
      // exam-start surge: 0 → VUS within START_S; then every student works through their own exam
      stages: [
        { duration: `${START_S}s`, target: VUS },
        { duration: `${EXAM_S + 30}s`, target: VUS },
      ],
      gracefulRampDown: '120s',
      gracefulStop: '120s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:autosave}': ['p(95)<800'],
    'http_req_duration{name:start}': ['p(95)<1500'],
    'http_req_duration{name:submit}': ['p(95)<1500'],
    submits_failed: ['count==0'],
    journeys_failed: ['count==0'],
    // report-only (creates the per-request submetrics shown in the summary)
    'http_req_duration{name:login}': ['p(95)<10000'],
    'http_req_duration{name:list_exams}': ['p(95)<10000'],
    'http_req_duration{name:questions}': ['p(95)<10000'],
    'http_req_duration{name:proctor}': ['p(95)<10000'],
    'http_req_duration{name:poll}': ['p(95)<10000'],
    'http_req_duration{name:result}': ['p(95)<10000'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const json = { headers: { 'Content-Type': 'application/json' } };
const auth = (token, name, phase) => ({ headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, tags: { name, phase } });
const pad = (n) => String(n).padStart(3, '0');
const rand = (a, b) => a + Math.random() * (b - a);

function answerFor(q) {
  if (q.type === 'mcq') return q.options[Math.floor(Math.random() * q.options.length)].id;
  if (q.type === 'true_false') return Math.random() < 0.8;
  return `Horizontal Pod Autoscaler (${Math.floor(Math.random() * 1000)})`;
}

export default function () {
  // Every VU is one student and takes the exam once; a VU that ran its exam just idles until the test ends.
  if (exec.vu.iterationInScenario > 0) {
    sleep(30);
    return;
  }
  const idx = ((exec.vu.idInTest - 1) % SEED.students) + 1;
  const email = `load.s${pad(idx)}@rub.edu.bt`;
  const t0 = Date.now();

  // ---- exam-start surge
  const lr = http.post(`${BASE}/api/auth/login`, JSON.stringify({ email, password: SEED.password }), { ...json, tags: { name: 'login', phase: 'start' } });
  if (!check(lr, { 'login 200': (r) => r.status === 200 })) return journeyFailed.add(1);
  const token = lr.json('accessToken');

  const ls = http.get(`${BASE}/api/schedules/mine`, auth(token, 'list_exams', 'start'));
  check(ls, { 'exam listed': (r) => r.status === 200 && (r.json('schedules') || []).some((s) => s.id === SEED.scheduleId) });

  const st = http.post(`${BASE}/api/sessions`, JSON.stringify({ scheduleId: SEED.scheduleId }), auth(token, 'start', 'start'));
  if (!check(st, { 'session started': (r) => r.status === 201 || r.status === 200 })) return journeyFailed.add(1);
  const attempt = st.json('attempt');
  const questions = st.json('questions');

  const qr = http.get(`${BASE}/api/sessions/${attempt.id}`, auth(token, 'questions', 'start'));
  check(qr, { 'questions loaded': (r) => r.status === 200 && r.json('questions').length === questions.length });
  timeToStart.add(Date.now() - t0);

  // ---- steady: autosave every ~SAVE_EVERY s; 3 proctoring events at random times
  const deadline = Date.parse(attempt.deadline);
  const early = Math.random() < 0.1; // ~10 % finish early, the rest in the last 2 minutes
  const submitAt = early ? Date.now() + rand(0.4, 0.8) * (deadline - Date.now()) : deadline - rand(5, 115) * 1000;
  const proctorAt = [rand(0.1, 0.9), rand(0.1, 0.9), rand(0.1, 0.9)].map((f) => Date.now() + f * (submitAt - Date.now())).sort();
  const types = ['tab_hidden', 'window_blur', 'copy', 'paste', 'fullscreen_exit'];
  let n = 0;
  while (Date.now() + SAVE_EVERY * 1000 < submitAt) {
    sleep(rand(SAVE_EVERY - 3, SAVE_EVERY + 3)); // think time
    const q = questions[n++ % questions.length];
    const phase = submitAt - Date.now() < 120e3 && !early ? 'deadline' : 'steady';
    const sv = http.put(`${BASE}/api/submissions/${attempt.id}/answers/${q.id}`, JSON.stringify({ answer: answerFor(q) }), auth(token, 'autosave', phase));
    if (check(sv, { 'autosave 200': (r) => r.status === 200 })) savesOk.add(1);
    while (proctorAt.length && Date.now() >= proctorAt[0]) {
      proctorAt.shift();
      http.post(`${BASE}/api/proctoring/events`, JSON.stringify({ attemptId: attempt.id, type: types[Math.floor(Math.random() * types.length)] }), auth(token, 'proctor', phase));
    }
  }
  const wait = (submitAt - Date.now()) / 1000;
  if (wait > 0) sleep(wait);

  // ---- deadline surge: final submit (idempotent: 202 first time, 200 on a retry)
  const sb = http.post(`${BASE}/api/submissions/${attempt.id}/submit`, null, auth(token, 'submit', early ? 'steady' : 'deadline'));
  if (check(sb, { 'submitted': (r) => r.status === 202 || r.status === 200 })) submitsOk.add(1);
  else submitsFailed.add(1);

  // ---- poll: submission status, then (published) results like the result page does
  for (let i = 0; i < 3; i++) {
    sleep(rand(2, 4));
    const ps = http.get(`${BASE}/api/submissions/${attempt.id}`, auth(token, 'poll', 'after'));
    if (ps.status === 200 && ps.json('submission.status') === 'submitted') break;
  }
  http.get(`${BASE}/api/results/mine`, auth(token, 'result', 'after'));
}

// Compact text summary + machine-readable JSON (scripts/k6-run.sh extracts it into load-tests/results/).
export function handleSummary(data) {
  const m = data.metrics;
  const v = (k, s) => (m[k] && m[k].values[s] !== undefined ? m[k].values[s] : null);
  const ms = (x) => (x === null ? '-' : `${Math.round(x)} ms`);
  const names = ['login', 'list_exams', 'start', 'questions', 'autosave', 'proctor', 'submit', 'poll', 'result'];
  const lines = [
    `k6 exam journey — ${VUS} VUs, exam ${SEED.durationMinutes} min, start surge ${START_S}s`,
    `requests ${v('http_reqs', 'count')}  (${(v('http_reqs', 'rate') || 0).toFixed(1)}/s)   failed ${((v('http_req_failed', 'rate') || 0) * 100).toFixed(2)} %`,
    `submits ok ${v('submits_ok', 'count') || 0}  failed ${v('submits_failed', 'count') || 0}   autosaves ok ${v('autosaves_ok', 'count') || 0}   journeys failed ${v('journeys_failed', 'count') || 0}`,
    `time to start (login → questions) p95 ${ms(v('time_to_start', 'p(95)'))}`,
    'request          p50        p95        p99        max',
  ];
  for (const n of names) {
    const k = `http_req_duration{name:${n}}`;
    if (m[k]) lines.push(`${n.padEnd(12)} ${ms(v(k, 'med')).padStart(8)} ${ms(v(k, 'p(95)')).padStart(10)} ${ms(v(k, 'p(99)')).padStart(10)} ${ms(v(k, 'max')).padStart(10)}`);
  }
  lines.push('thresholds:');
  for (const [k, def] of Object.entries(data.metrics)) {
    if (def.thresholds) for (const [t, r] of Object.entries(def.thresholds)) lines.push(`  ${r.ok ? 'PASS' : 'FAIL'}  ${k}  ${t}`);
  }
  return { stdout: `\n${lines.join('\n')}\n\n=====K6-SUMMARY-JSON=====\n${JSON.stringify(data)}\n=====END-K6-SUMMARY=====\n` };
}
