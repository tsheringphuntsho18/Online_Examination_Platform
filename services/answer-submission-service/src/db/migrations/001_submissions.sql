CREATE TABLE submissions (
  attempt_id         uuid PRIMARY KEY,
  exam_id            uuid NOT NULL,
  schedule_id        uuid NOT NULL,
  student_id         uuid NOT NULL,
  question_ids       uuid[] NOT NULL,
  deadline           timestamptz NOT NULL,
  status             text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted')),
  submitted_at       timestamptz,
  submit_reason      text CHECK (submit_reason IN ('student', 'deadline')),
  event_published_at timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
-- deadline sweeper
CREATE INDEX submissions_open_deadline_idx ON submissions (deadline) WHERE status = 'in_progress';
-- outbox: finalized but event not yet confirmed by the broker
CREATE INDEX submissions_unpublished_idx ON submissions (submitted_at) WHERE status = 'submitted' AND event_published_at IS NULL;
CREATE INDEX submissions_student_idx ON submissions (student_id);

CREATE TABLE answers (
  attempt_id  uuid NOT NULL REFERENCES submissions (attempt_id) ON DELETE CASCADE,
  question_id uuid NOT NULL,
  answer      jsonb,
  saved_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (attempt_id, question_id)
);
