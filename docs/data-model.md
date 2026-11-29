# Data Model

One PostgreSQL 16 instance with **one database and one user per service** (`<svc>_db` / `<svc>_user`,
created by `scripts/db/init-databases.sh`). A service only ever connects to its own database.
Cross-service data is fetched over `/internal` HTTP or carried in events (copies are noted as such).
Each database has a `schema_migrations(version text primary key, applied_at timestamptz)` table
maintained by the shared migration runner, which takes a Postgres advisory lock so concurrent replicas are safe.

All `id` columns are `uuid` and all timestamps are `timestamptz` (UTC).

## Auth (`auth_db`) + Redis
- `credentials(user_id PK, email UNIQUE (lower-cased), password_hash, created_at, updated_at)`
- Redis: `auth:refresh:<jti>` → userId (TTL = refresh TTL), `auth:user-refresh:<userId>` set of jtis (logout-all),
  `auth:reset:<sha256(token)>` → userId (TTL 30 min)

## User (`user_db`)
- `users(id PK, email UNIQUE, full_name, role CHECK in (student,teacher,admin), status CHECK in (active,disabled), created_at, updated_at)`

## Course (`course_db`)
- `courses(id PK, code UNIQUE, title, description, teacher_id, created_at, updated_at)`
- `course_modules(id PK, course_id FK, title, position, created_at)`
- `enrolments(course_id FK, student_id, enrolled_at, PK(course_id, student_id))`, index on `student_id`

## Question Bank (`question_db`)
- `questions(id PK, owner_id, course_id NULL, type CHECK in (mcq,true_false,short_answer), text, options jsonb ([{id,text}]),
  correct_answer jsonb, marks numeric(6,2), category, tags text[], archived bool, created_at, updated_at)`

## Exam Management (`exam_db`)
- `exams(id PK, course_id, title, description, duration_minutes, pass_mark_percent, rules jsonb ({shuffleQuestions, showResultsImmediately}),
  status CHECK in (draft,published,archived), total_marks numeric, created_by, published_at, created_at, updated_at)`. A published exam's question list is locked
- `exam_questions(exam_id FK, question_id, position, marks, PK(exam_id, question_id))`

## Scheduling (`scheduling_db`)
- `schedules(id PK, exam_id, course_id, exam_title (copy), duration_minutes (copy), start_at, end_at CHECK end_at > start_at, created_by, created_at)`

## Exam Session (Redis only, AOF persistence)
- `session:attempt:<attemptId>` → JSON `{id, examId, scheduleId, courseId, teacherId, studentId, title, durationMinutes, totalMarks, startedAt, deadline, status, submittedAt, questions[] (answers stripped, in per-attempt order)}`
- `session:lock:start:<studentId>:<scheduleId>` → 30 s `SET NX` lock so a double click can't create two attempts
- `session:student:<studentId>:schedule:<scheduleId>` → attemptId (`SET NX`, so start is idempotent and allows one attempt)
- `session:active` sorted set: member attemptId, score = deadline (ms). `exam_active_sessions = ZCOUNT(now, +inf)`
- Keys expire `SESSION_RETENTION_HOURS` after the deadline.

## Answer Submission (`submission_db`)
- `submissions(attempt_id PK, exam_id, schedule_id, student_id, question_ids uuid[], deadline, status CHECK in (in_progress,submitted),
  submitted_at, submit_reason (student|deadline), event_published_at NULL, created_at)`
- `answers(attempt_id FK, question_id, answer jsonb, saved_at, PK(attempt_id, question_id))`
- An autosave is one conditional upsert: rejected unless `status='in_progress' AND now() <= deadline + grace`.

## Auto-Grading (`grading_db`)
- `graded_attempts(attempt_id PK, exam_id, exam_title, course_id, teacher_id, student_id, auto_score, auto_max, max_score, pass_mark_percent,
  manual_pending int, graded_at, events_published_at)`. The PK makes the consumer idempotent; a NULL `events_published_at` means "re-publish on redelivery"
- `graded_answers(attempt_id, question_id, type, answer jsonb, correct bool NULL, score NULL, max_marks, PK(attempt_id, question_id))`

## Manual Grading (`manual_grading_db`)
- `manual_items(id PK, attempt_id, exam_id, exam_title, course_id, teacher_id, student_id, question_id, question_text, model_answer, answer, max_marks,
  score NULL, feedback, graded_by, graded_at, created_at, UNIQUE(attempt_id, question_id))`. Grading locks all items of the attempt,
  so exactly one "manual part complete" event is sent

## Result (`result_db`)
- `results(attempt_id PK, exam_id, exam_title, course_id, teacher_id, student_id, max_score, pass_mark_percent, auto_received bool,
  manual_required int, total_score, passed bool, status CHECK in (grading,graded,published), graded_at, published_at, created_at, updated_at)`
- `result_items(attempt_id FK, question_id, source (auto|manual), score, max_marks, feedback, PK(attempt_id, question_id))`
- Totals are always recomputed from `result_items`, so a redelivered event can't double-count.

## Proctoring (`proctoring_db`)
- `attempt_flags(attempt_id PK, exam_id, exam_title, student_id, teacher_id, flag_count, flagged_event_sent bool, last_type, last_event_at, created_at)`.
  This is also the local cache of the attempt metadata fetched from Exam Session
- `proctoring_events(id PK, attempt_id FK, exam_id, student_id, type, occurred_at, details jsonb, created_at)`

## Notification (`notification_db`)
- `notifications(id PK, user_id, type, title, body, data jsonb, source_event_id, read_at, created_at, UNIQUE(source_event_id, user_id))`

## Analytics & Audit (`analytics_db`)
- `audit_log(id PK, event_id UNIQUE, occurred_at, service, actor_id, actor_role, action, entity, entity_id, metadata jsonb, request_id, trace_id)`
- `submission_facts(attempt_id PK, exam_id, student_id, submitted_at, reason)`
- `result_facts(attempt_id PK, exam_id, exam_title, teacher_id, student_id, score, max_score, passed, graded_at, published_at)`
- `question_facts(attempt_id, question_id, exam_id, score, max_marks, PK(attempt_id, question_id))`. Question difficulty = 1 − avg(score/max)
- `flag_facts(attempt_id PK, exam_id, student_id, flag_count, flagged_at)`

## Shared: `outbox` table (services with `outbox: true`: scheduling, manual-grading, result, proctoring)
- `outbox(id bigserial PK, event_id UNIQUE, routing_key, data jsonb, headers jsonb (traceparent, x-request-id), created_at, published_at)`.
  Created by `packages/common/src/outbox.js` (not by service migrations). Published rows are deleted after 1 day.
