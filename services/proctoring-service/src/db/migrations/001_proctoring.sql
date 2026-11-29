CREATE TABLE attempt_flags (
  attempt_id         uuid PRIMARY KEY,
  exam_id            uuid NOT NULL,
  exam_title         text,
  student_id         uuid NOT NULL,
  teacher_id         uuid NOT NULL,
  flag_count         int NOT NULL DEFAULT 0,
  flagged_event_sent boolean NOT NULL DEFAULT false,
  last_type          text,
  last_event_at      timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attempt_flags_exam_idx ON attempt_flags (exam_id);
CREATE INDEX attempt_flags_teacher_idx ON attempt_flags (teacher_id);

CREATE TABLE proctoring_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id  uuid NOT NULL REFERENCES attempt_flags (attempt_id) ON DELETE CASCADE,
  exam_id     uuid NOT NULL,
  student_id  uuid NOT NULL,
  type        text NOT NULL,
  occurred_at timestamptz NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX proctoring_events_attempt_idx ON proctoring_events (attempt_id, occurred_at);
