CREATE TABLE exams (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id         uuid NOT NULL,
  title             text NOT NULL,
  description       text NOT NULL DEFAULT '',
  duration_minutes  int  NOT NULL CHECK (duration_minutes BETWEEN 1 AND 600),
  pass_mark_percent numeric(5,2) NOT NULL DEFAULT 50 CHECK (pass_mark_percent BETWEEN 0 AND 100),
  rules             jsonb NOT NULL DEFAULT '{}'::jsonb,
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  total_marks       numeric(8,2) NOT NULL DEFAULT 0,
  created_by        uuid NOT NULL,
  published_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exams_course_idx ON exams (course_id);
CREATE INDEX exams_created_by_idx ON exams (created_by);

CREATE TABLE exam_questions (
  exam_id     uuid NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
  question_id uuid NOT NULL,
  position    int  NOT NULL,
  marks       numeric(6,2) NOT NULL CHECK (marks > 0),
  PRIMARY KEY (exam_id, question_id)
);
