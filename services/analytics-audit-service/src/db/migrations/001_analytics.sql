-- Read models built from events only (this service never reads another service's database).
CREATE TABLE audit_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    text NOT NULL UNIQUE,      -- idempotent consumer
  occurred_at timestamptz NOT NULL,
  service     text NOT NULL,
  actor_id    uuid,
  actor_role  text,
  action      text NOT NULL,
  entity      text NOT NULL,
  entity_id   text,
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id  text,
  trace_id    text
);
CREATE INDEX audit_log_time_idx ON audit_log (occurred_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id);

CREATE TABLE submission_facts (
  attempt_id   uuid PRIMARY KEY,
  exam_id      uuid NOT NULL,
  student_id   uuid NOT NULL,
  submitted_at timestamptz NOT NULL,
  reason       text
);
CREATE INDEX submission_facts_exam_idx ON submission_facts (exam_id);

CREATE TABLE result_facts (
  attempt_id   uuid PRIMARY KEY,
  exam_id      uuid NOT NULL,
  exam_title   text NOT NULL,
  teacher_id   uuid NOT NULL,
  student_id   uuid NOT NULL,
  score        numeric(8,2) NOT NULL,
  max_score    numeric(8,2) NOT NULL,
  passed       boolean,
  graded_at    timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX result_facts_exam_idx ON result_facts (exam_id);

CREATE TABLE question_facts (
  attempt_id  uuid NOT NULL,
  question_id uuid NOT NULL,
  exam_id     uuid NOT NULL,
  score       numeric(6,2) NOT NULL,
  max_marks   numeric(6,2) NOT NULL,
  PRIMARY KEY (attempt_id, question_id)
);
CREATE INDEX question_facts_exam_idx ON question_facts (exam_id);

CREATE TABLE flag_facts (
  attempt_id uuid PRIMARY KEY,
  exam_id    uuid NOT NULL,
  student_id uuid NOT NULL,
  flag_count int NOT NULL,
  flagged_at timestamptz NOT NULL DEFAULT now()
);
