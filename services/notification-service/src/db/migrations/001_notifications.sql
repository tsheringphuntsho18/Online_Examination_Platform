CREATE TABLE notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL,
  type            text NOT NULL,
  title           text NOT NULL,
  body            text NOT NULL DEFAULT '',
  data            jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_event_id text NOT NULL,
  read_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_event_id, user_id)               -- idempotent consumer
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
