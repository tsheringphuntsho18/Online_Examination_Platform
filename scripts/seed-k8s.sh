#!/usr/bin/env bash
# Seed demo data into the Kind cluster through the ingress (http://exam.local).
# The bootstrap admin password is read from the local secrets file created by scripts/seal-secrets.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
VALUES="${EXAM_KEY_DIR:-$HOME/.config/exam-platform}/secrets.env"
[[ -f "$VALUES" ]] && export BOOTSTRAP_ADMIN_PASSWORD="$(sed -n 's/^BOOTSTRAP_ADMIN_PASSWORD=//p' "$VALUES")"
export GATEWAY_URL="${GATEWAY_URL:-http://exam.local}"
exec node scripts/seed.mjs
