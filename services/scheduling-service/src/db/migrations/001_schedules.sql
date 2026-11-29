CREATE TABLE schedules (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id          uuid NOT NULL,
  course_id        uuid NOT NULL,
  exam_title       text NOT NULL,   -- copy from exam-management at scheduling time
  duration_minutes int  NOT NULL,   -- copy (exam is locked once published)
  start_at         timestamptz NOT NULL,
  end_at           timestamptz NOT NULL,
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (end_at > start_at)
);
CREATE INDEX schedules_exam_idx ON schedules (exam_id);
CREATE INDEX schedules_course_idx ON schedules (course_id, start_at);
