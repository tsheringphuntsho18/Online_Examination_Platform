# API Reference

All public traffic enters through the **API Gateway** (`http://localhost:8080` in Compose).
The gateway routes `/api/<short-name>/*` to the owning service **without rewriting the path**
(every service mounts its public router at `/api/<short-name>`). Paths containing `/internal`
are **never** routed by the gateway (404).

Conventions

- Auth: `Authorization: Bearer <accessToken>` (JWT, HS256). The gateway verifies it and forwards
  `X-User-Id`, `X-User-Role`, `X-Request-Id` (and strips any client-supplied `X-User-*`).
- Roles: `student`, `teacher`, `admin`. "teacher" routes also allow `admin` unless stated otherwise.
- Bodies are JSON, validated with zod. IDs are UUIDs, timestamps UTC ISO-8601.
- Errors: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": {...} } }`.
  Common codes: `VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404,
  `CONFLICT` 409, `DEADLINE_PASSED` 409, `RATE_LIMITED` 429, `UPSTREAM_UNAVAILABLE` 502/503, `INTERNAL` 500.
- Lists accept `limit` (default 50, max 200) and `offset`.
- Every service also exposes `GET /healthz`, `GET /readyz`, `GET /metrics` (not routed by the gateway).
- `/internal/*` routes are service-to-service only. They trust the caller; since Phase 4 NetworkPolicies allow only the callers listed below (docs/security.md).

## Gateway routing table

| Prefix | Upstream (port 3000) | Public (no JWT) |
|---|---|---|
| `/api/auth` | auth-service | `POST register, login, refresh, password-reset/request, password-reset/confirm` |
| `/api/users` | user-service | – |
| `/api/courses` | course-service | – |
| `/api/questions` | question-bank-service | – |
| `/api/exams` | exam-management-service | – |
| `/api/schedules` | scheduling-service | – |
| `/api/sessions` | exam-session-service | – |
| `/api/submissions` | answer-submission-service | – |
| `/api/grading` | auto-grading-service | – |
| `/api/manual-grading` | manual-grading-service | – |
| `/api/results` | result-service | – |
| `/api/proctoring` | proctoring-service | – |
| `/api/notifications` | notification-service | – |
| `/api/analytics` | analytics-audit-service | – |

Rate limits (env-configurable): general `RATE_LIMIT_MAX` per minute per user (or IP when anonymous),
stricter `AUTH_RATE_LIMIT_MAX` per minute per IP on the public auth routes.
The store is in-memory per replica (the effective limit scales with replica count). This is documented
and acceptable for Phase 1.

---

## 2. Auth — `/api/auth`

| Method & path | Role | Body / query | Response |
|---|---|---|---|
| `GET /config` | public | – | `{allowedEmailDomains}` (for the UI) |
| `POST /register` | public | `{email, password(min 8), fullName}` | 201 `{user, accessToken, refreshToken, expiresIn}`. Always creates a **student**. 400 `EMAIL_DOMAIN_NOT_ALLOWED` outside `ALLOWED_EMAIL_DOMAINS` |
| `POST /login` | public | `{email, password}` | 200 `{user, accessToken, refreshToken, expiresIn}` |
| `POST /refresh` | public | `{refreshToken}` | 200 new pair (rotation: the old refresh token is revoked) |
| `POST /logout` | any | `{refreshToken}` | 204 (revokes the refresh token) |
| `POST /password-reset/request` | public | `{email}` | 202 always. The reset token is **logged**, not emailed |
| `POST /password-reset/confirm` | public | `{token, newPassword}` | 204. Revokes all of the user's refresh tokens |
| `GET /me` | any | – | `{user}` (from User Service) |
| `POST /users` | admin | `{email, password, fullName, role}` | 201 `{user}`. Creates a teacher, admin or student (same domain rule) |

Internal: none. On startup Auth idempotently creates the bootstrap admin from `BOOTSTRAP_ADMIN_*`.
**Email domain policy:** `ALLOWED_EMAIL_DOMAINS` (default in Compose: `rub.edu.bt`; comma-separated; subdomains such as
`cst.rub.edu.bt` are included; empty = any). It applies to every account creation (register, admin create, bootstrap admin). Login is not restricted.
The access token carries `sub`, `role`, `email` and `jti`, with a short TTL (`JWT_ACCESS_TTL`, default 15m).
The role is read from User Service at login and refresh, so role changes apply on the next refresh.

## 3. User — `/api/users`

| Method & path | Role | Notes |
|---|---|---|
| `GET /me` | any | Own profile |
| `PATCH /me` | any | `{fullName}` |
| `GET /` | teacher, admin | `?role&search&limit&offset`. Teachers use this to pick students to enrol |
| `GET /:id` | teacher, admin | |
| `PATCH /:id/role` | admin | `{role}` |
| `PATCH /:id/status` | admin | `{status: active\|disabled}`. Disabled users cannot log in |

Internal: `POST /internal/users` `{id,email,fullName,role}` (idempotent on id), `GET /internal/users/:id`,
`POST /internal/users/batch` `{ids}` → `{users}`.

## 4. Course — `/api/courses`

| Method & path | Role | Notes |
|---|---|---|
| `POST /` | teacher | `{code, title, description?}`. The caller becomes the course teacher |
| `GET /` | any | teacher: own courses; student: enrolled courses; admin: all |
| `GET /:id` | any (scoped) | Includes modules |
| `PATCH /:id` | owner teacher | `{title?, description?}` |
| `POST /:id/modules` | owner teacher | `{title, position?}` |
| `GET /:id/enrolments` | owner teacher | `{enrolments:[{studentId, enrolledAt}]}` |
| `POST /:id/enrolments` | owner teacher | `{studentIds:[]}` (idempotent) |
| `DELETE /:id/enrolments/:studentId` | owner teacher | |

Internal: `GET /internal/courses/:id`, `GET /internal/courses/:id/enrolments`,
`GET /internal/courses/:id/enrolments/:studentId` → `{enrolled}`, `GET /internal/students/:studentId/courses` → `{courseIds}`.

## 5. Question Bank — `/api/questions`

| Method & path | Role | Notes |
|---|---|---|
| `POST /` | teacher | `{type: mcq\|true_false\|short_answer, text, options?:[{id,text}], correctAnswer, marks, courseId?, category?, tags?}` |
| `GET /` | teacher | `?courseId&type&category&tag`. Own questions (admin: all). **Includes answers** |
| `GET /:id` | owner teacher | |
| `PATCH /:id` | owner teacher | |
| `DELETE /:id` | owner teacher | Soft delete (`archived=true`) so exams that reference it keep working |

`correctAnswer`: mcq → option id (string); true_false → boolean; short_answer → model answer text (reference only, optional).

Internal: `POST /internal/questions/batch` `{ids, includeAnswers}` → `{questions}`.

## 6. Exam Management — `/api/exams`

| Method & path | Role | Notes |
|---|---|---|
| `POST /` | teacher | `{courseId, title, description?, durationMinutes, passMarkPercent, rules?:{shuffleQuestions}, questions:[{questionId, marks?}]}`. Checks course ownership and that the questions exist |
| `GET /` | teacher | `?courseId&status`. Own exams (admin: all) |
| `GET /:id` | owner teacher | Exam + questions (with answers, for the author) |
| `PATCH /:id` | owner teacher | Draft only |
| `PUT /:id/questions` | owner teacher | Draft only. Replaces the question list |
| `POST /:id/publish` | owner teacher | draft → published (locks the question list). Needs ≥1 question |

Internal: `GET /internal/exams/:id` (metadata), `GET /internal/exams/:id/paper` (ordered questions **without answers**, plus marks),
`GET /internal/exams/:id/answer-key` (questions with answers + marks + passMark + teacherId).

## 7. Scheduling — `/api/schedules`

| Method & path | Role | Notes |
|---|---|---|
| `POST /` | teacher | `{examId, startAt, endAt}`. The exam must be published and owned by the caller. Publishes `exam.scheduled` |
| `GET /` | teacher | `?examId`. Own schedules |
| `GET /mine` | student | Schedules for the student's enrolled courses, with `state: upcoming\|open\|closed` and `serverNow` |
| `GET /:id` | any (scoped) | |
| `DELETE /:id` | owner teacher | Only before `startAt` |

Internal: `GET /internal/schedules/:id/eligibility?studentId=` → `{eligible, reason?, schedule}`. Eligible means the window is
open now **and** the student is enrolled in the course (checked live with Course Service).

## 8. Exam Session — `/api/sessions`

| Method & path | Role | Notes |
|---|---|---|
| `POST /` | student | `{scheduleId}`. **Start or resume**. Checks eligibility (Scheduling), loads the paper (Exam Management → Question Bank, answers stripped), stores the attempt in Redis with a server-side `deadline = min(now + duration, window end)`, and registers it with Answer Submission. Idempotent per student+schedule. 409 `ATTEMPT_SUBMITTED` if already finished |
| `GET /by-schedule/:scheduleId` | student | `{attempt}` or 404 |
| `GET /:attemptId` | owner student | `{attempt:{id, examId, title, startedAt, deadline, serverNow, remainingSeconds, status}, questions}` |

Internal: `GET /internal/attempts/:id`, `POST /internal/attempts/:id/complete` (called by Answer Submission on every finalize).
The session never auto-submits by itself: Answer Submission owns the deadline sweeper (it holds the answers).
`exam_active_sessions` = `ZCOUNT session:active now +inf`, so expired attempts stop counting immediately.

## 9. Answer Submission — `/api/submissions`

| Method & path | Role | Notes |
|---|---|---|
| `GET /:attemptId` | owner student, teacher | `{submission:{status, deadline, submittedAt}, answers:[{questionId, answer, savedAt}]}` |
| `PUT /:attemptId/answers/:questionId` | owner student | `{answer}` (string \| boolean). Autosave. 409 `DEADLINE_PASSED` / `ALREADY_SUBMITTED` |
| `PUT /:attemptId/answers` | owner student | `{answers:[{questionId, answer}]}`. Batch autosave (periodic flush) |
| `POST /:attemptId/submit` | owner student | Final submit (idempotent). Publishes `submission.finalized` |

Internal: `POST /internal/submissions` `{attemptId, examId, scheduleId, studentId, questionIds, deadline}` (idempotent).

Background jobs (every replica; rows claimed with `FOR UPDATE SKIP LOCKED`, so no double work):
- **deadline sweeper** (`DEADLINE_SWEEP_INTERVAL_MS`, 5 s): finalizes `in_progress` attempts past `deadline + SUBMISSION_GRACE_SECONDS` using the saved answers.
- **outbox**: republishes `submission.finalized` for finalized rows whose publish was never confirmed (`OUTBOX_REPUBLISH_AFTER_SECONDS`).

A student submit after the deadline still finalizes (reason `deadline`), so saved answers are never lost.

## 10. Auto-Grading — `/api/grading`

Consumes `grading.queue` (`submission.finalized`).

| Method & path | Role | Notes |
|---|---|---|
| `GET /attempts/:attemptId` | teacher (exam owner) | Per-question auto grading detail |

`GRADING_SIMULATED_DELAY_MS` (default 0) adds an artificial delay per submission so a backlog in `grading.queue` can be shown in load tests.

## 11. Manual Grading — `/api/manual-grading`

Consumes `manual-grading.requests` (`grading.manual_required`).

| Method & path | Role | Notes |
|---|---|---|
| `GET /items` | teacher | `?status=pending\|graded&examId`. Items for the teacher's exams (admin: all) |
| `GET /items/:id` | teacher | |
| `POST /items/:id/grade` | teacher | `{score (0..maxMarks), feedback?}`. When every item of an attempt is graded, publishes `grading.completed` (source `manual`) |

## 12. Result — `/api/results`

Consumes `result.grading` (`grading.completed`).

| Method & path | Role | Notes |
|---|---|---|
| `GET /mine` | student | Published results only |
| `GET /attempts/:attemptId` | owner student (published) / teacher | Includes per-question scores and feedback |
| `GET /exams/:examId` | teacher | All attempts with `status: grading\|graded\|published` |
| `POST /exams/:examId/publish` | owner teacher | Publishes all **graded** results → `result.published`. Returns `{published, pending}` |

## 13. Proctoring — `/api/proctoring`

| Method & path | Role | Notes |
|---|---|---|
| `POST /events` | owner student | `{attemptId, type: tab_hidden\|window_blur\|copy\|paste\|context_menu\|fullscreen_exit, occurredAt?, details?}`. Only for active attempts (checked once with Exam Session, then cached). Publishes `proctoring.flagged` exactly once, when the count reaches `PROCTORING_FLAG_THRESHOLD`. A client `occurredAt` more than 60 s off the server clock is replaced |
| `GET /flags` | teacher | `?examId`. Per-attempt event counts (with student names) and the threshold |
| `GET /attempts/:attemptId/events` | teacher | |

## 14. Notification — `/api/notifications`

Consumes `notification.events`. "Email" is a structured log line.

| Method & path | Role | Notes |
|---|---|---|
| `GET /mine` | any | `?unread=true` → `{notifications, unreadCount}` (latest 100) |
| `POST /:id/read` | owner | |
| `POST /read-all` | any | |

## 15. Analytics & Audit — `/api/analytics`

Consumes `analytics.events` (`audit.#`, `submission.finalized`, `result.compiled`, `result.published`, `proctoring.flagged`).

| Method & path | Role | Notes |
|---|---|---|
| `GET /overview` | admin | Counts of audit events, submissions, graded results, flags |
| `GET /exams` | teacher | Per-exam summary |
| `GET /exams/:examId/stats` | teacher | `{attempts, avg, min, max, passRate, questions:[{questionId, avgPct, difficulty}], flags}` |
| `GET /audit` | admin | `?service&actorId&action&entity&from&to&limit&offset` |
