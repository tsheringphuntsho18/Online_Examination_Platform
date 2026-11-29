CREATE TABLE results (
  attempt_id        uuid PRIMARY KEY,
  exam_id           uuid NOT NULL,
  exam_title        text NOT NULL,
  course_id         uuid NOT NULL,
  teacher_id        uuid NOT NULL,
  student_id        uuid NOT NULL,
  max_score         numeric(8,2),
  pass_mark_percent numeric(5,2),
  auto_received     boolean NOT NULL DEFAULT false,
  manual_required   int NOT NULL DEFAULT 0,
  total_score       numeric(8,2) NOT NULL DEFAULT 0,
  passed            boolean,
  status            text NOT NULL DEFAULT 'grading' CHECK (status IN ('grading', 'graded', 'published')),
  graded_at         timestamptz,
  published_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX results_exam_idx ON results (exam_id, status);
CREATE INDEX results_student_idx ON results (student_id) WHERE status = 'published';

CREATE TABLE result_items (
  attempt_id  uuid NOT NULL REFERENCES results (attempt_id) ON DELETE CASCADE,
  question_id uuid NOT NULL,
  source      text NOT NULL CHECK (source IN ('auto', 'manual')),
  score       numeric(6,2) NOT NULL,
  max_marks   numeric(6,2) NOT NULL,
  feedback    text,
  PRIMARY KEY (attempt_id, question_id)
);
