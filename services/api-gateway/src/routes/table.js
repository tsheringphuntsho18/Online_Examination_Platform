// Gateway routing table: /api/<prefix>/* → upstream service (path forwarded unchanged).
// `env` names the config variable holding the upstream base URL.
// `public` lists [method, exact path] pairs reachable without a JWT.
export const ROUTES = [
  {
    prefix: '/api/auth',
    env: 'AUTH_SERVICE_URL',
    public: [
      ['GET', '/api/auth/config'],
      ['POST', '/api/auth/register'],
      ['POST', '/api/auth/login'],
      ['POST', '/api/auth/refresh'],
      ['POST', '/api/auth/password-reset/request'],
      ['POST', '/api/auth/password-reset/confirm'],
    ],
  },
  { prefix: '/api/users', env: 'USER_SERVICE_URL' },
  { prefix: '/api/courses', env: 'COURSE_SERVICE_URL' },
  { prefix: '/api/questions', env: 'QUESTION_BANK_SERVICE_URL' },
  { prefix: '/api/exams', env: 'EXAM_MANAGEMENT_SERVICE_URL' },
  { prefix: '/api/schedules', env: 'SCHEDULING_SERVICE_URL' },
  { prefix: '/api/sessions', env: 'EXAM_SESSION_SERVICE_URL' },
  { prefix: '/api/submissions', env: 'ANSWER_SUBMISSION_SERVICE_URL' },
  { prefix: '/api/grading', env: 'AUTO_GRADING_SERVICE_URL' },
  { prefix: '/api/manual-grading', env: 'MANUAL_GRADING_SERVICE_URL' },
  { prefix: '/api/results', env: 'RESULT_SERVICE_URL' },
  { prefix: '/api/proctoring', env: 'PROCTORING_SERVICE_URL' },
  { prefix: '/api/notifications', env: 'NOTIFICATION_SERVICE_URL' },
  { prefix: '/api/analytics', env: 'ANALYTICS_AUDIT_SERVICE_URL' },
];

/** Longest-prefix match on a path segment boundary. */
export function matchRoute(path) {
  let best = null;
  for (const r of ROUTES) {
    if ((path === r.prefix || path.startsWith(`${r.prefix}/`)) && (!best || r.prefix.length > best.prefix.length)) best = r;
  }
  return best;
}

export function isPublic(route, method, path) {
  const p = path.replace(/\/+$/, '');
  return (route.public || []).some(([m, rp]) => m === method && rp === p);
}
