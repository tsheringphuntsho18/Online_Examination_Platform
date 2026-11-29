CREATE TABLE manual_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id    uuid NOT NULL,
  exam_id       uuid NOT NULL,
  exam_title    text NOT NULL,
  course_id     uuid NOT NULL,
  teacher_id    uuid NOT NULL,
  student_id    uuid NOT NULL,
  question_id   uuid NOT NULL,
  question_text text NOT NULL,
  model_answer  text,
  answer        jsonb,
  max_marks     numeric(6,2) NOT NULL,
  score         numeric(6,2),
  feedback      text,
  graded_by     uuid,
  graded_at     timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, question_id)              -- idempotent consumer
);
CREATE INDEX manual_items_queue_idx ON manual_items (teacher_id, created_at) WHERE score IS NULL;
CREATE INDEX manual_items_attempt_idx ON manual_items (attempt_id);
