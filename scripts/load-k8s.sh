#!/usr/bin/env bash
# Phase 3 HPA load test against the Kind cluster (http://exam.local). Same env knobs as scripts/load.mjs:
#   scripts/load-k8s.sh                                   # 300 active attempts → exam-session HPA
#   SAVES_PER_SEC=150 SAVE_SECONDS=240 scripts/load-k8s.sh  # + autosaves → answer-submission HPA
#   SUBMIT=true scripts/load-k8s.sh                       # + submit all → grading.queue → auto-grading HPA
# Watch it with:  kubectl get hpa -n exam-app -w
set -euo pipefail
cd "$(dirname "$0")/.."
VALUES="${EXAM_KEY_DIR:-$HOME/.config/exam-platform}/secrets.env"
[[ -f "$VALUES" ]] && export BOOTSTRAP_ADMIN_PASSWORD="$(sed -n 's/^BOOTSTRAP_ADMIN_PASSWORD=//p' "$VALUES")"
export GATEWAY_URL="${GATEWAY_URL:-http://exam.local}"
exec node scripts/load.mjs
