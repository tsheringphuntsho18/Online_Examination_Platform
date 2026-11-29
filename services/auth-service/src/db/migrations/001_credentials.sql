-- Auth owns only credentials. Profiles and roles live in user-service.
CREATE TABLE credentials (
  user_id       uuid PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
