CREATE TABLE questions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       uuid NOT NULL,
  course_id      uuid,
  type           text NOT NULL CHECK (type IN ('mcq', 'true_false', 'short_answer')),
  text           text NOT NULL,
  options        jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{id, text}] for mcq
  correct_answer jsonb,                                -- mcq: option id, true_false: boolean, short_answer: model answer
  marks          numeric(6,2) NOT NULL CHECK (marks > 0),
  category       text,
  tags           text[] NOT NULL DEFAULT '{}',
  archived       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX questions_owner_idx ON questions (owner_id) WHERE NOT archived;
CREATE INDEX questions_course_idx ON questions (course_id);
CREATE INDEX questions_tags_idx ON questions USING gin (tags);
