#!/usr/bin/env bash
# Run the Phase 1 end-to-end smoke test against the Kind cluster through the ingress (http://exam.local).
# The bootstrap admin password is read from the local secrets file created by scripts/seal-secrets.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
VALUES="${EXAM_KEY_DIR:-$HOME/.config/exam-platform}/secrets.env"
if ! getent hosts exam.local >/dev/null; then
  echo 'exam.local does not resolve. Add it once:  echo "127.0.0.1 exam.local" | sudo tee -a /etc/hosts' >&2
  exit 1
fi
[[ -f "$VALUES" ]] && export BOOTSTRAP_ADMIN_PASSWORD="$(sed -n 's/^BOOTSTRAP_ADMIN_PASSWORD=//p' "$VALUES")"
export GATEWAY_URL="${GATEWAY_URL:-http://exam.local}"
# Phase 3: services export traces to the OpenTelemetry Collector, so audit entries carry trace ids again
# (EXPECT_TRACES=false skips that check, e.g. on a cluster without the monitoring stack).
export EXPECT_TRACES="${EXPECT_TRACES:-true}"
exec node scripts/smoke.mjs
