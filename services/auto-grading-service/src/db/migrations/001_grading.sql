CREATE TABLE graded_attempts (
  attempt_id          uuid PRIMARY KEY,   -- idempotency key: one grading per attempt
  exam_id             uuid NOT NULL,
  exam_title          text NOT NULL,
  course_id           uuid NOT NULL,
  teacher_id          uuid NOT NULL,
  student_id          uuid NOT NULL,
  auto_score          numeric(8,2) NOT NULL,
  auto_max            numeric(8,2) NOT NULL,
  max_score           numeric(8,2) NOT NULL,
  pass_mark_percent   numeric(5,2) NOT NULL,
  manual_pending      int NOT NULL,
  graded_at           timestamptz NOT NULL DEFAULT now(),
  events_published_at timestamptz
);
CREATE INDEX graded_attempts_exam_idx ON graded_attempts (exam_id);

CREATE TABLE graded_answers (
  attempt_id  uuid NOT NULL REFERENCES graded_attempts (attempt_id) ON DELETE CASCADE,
  question_id uuid NOT NULL,
  type        text NOT NULL,
  answer      jsonb,
  correct     boolean,          -- null for short answers (manual)
  score       numeric(6,2),     -- null until graded (manual)
  max_marks   numeric(6,2) NOT NULL,
  PRIMARY KEY (attempt_id, question_id)
);
