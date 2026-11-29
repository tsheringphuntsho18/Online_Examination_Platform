#!/bin/sh
# Postgres entrypoint init script: one database + one login role per service.
# Runs only on first start of an empty data volume (docker-entrypoint-initdb.d).
# SERVICE_DATABASES: space-separated names, e.g. "auth user course" → auth_db/auth_user, ...
set -eu
for name in ${SERVICE_DATABASES}; do
  echo "creating database ${name}_db with owner ${name}_user"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE ${name}_user LOGIN PASSWORD '${SERVICE_DB_PASSWORD}';
CREATE DATABASE ${name}_db OWNER ${name}_user;
REVOKE ALL ON DATABASE ${name}_db FROM PUBLIC;
SQL
done
