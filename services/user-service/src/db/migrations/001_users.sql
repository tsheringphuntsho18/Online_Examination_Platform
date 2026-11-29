CREATE TABLE users (
  id         uuid PRIMARY KEY,
  email      text NOT NULL UNIQUE,
  full_name  text NOT NULL,
  role       text NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_role_idx ON users (role);
