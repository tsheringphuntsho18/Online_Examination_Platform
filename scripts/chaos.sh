#!/usr/bin/env bash
# Phase 5.4 chaos during a load test (scripts/k6-run.sh runs it with CHAOS=1, ~90 s after the k6 start).
# Deletes a random pod of exam-session, answer-submission and auto-grading (twice each, in random order; a pod is
# deleted only when its service is fully Ready again: one failure at a time), and restarts the Valkey (Redis) pod
# once. With AOF on, the live exam sessions must survive the Redis restart: exam_active_sessions is compared.
#   scripts/chaos.sh            ROUNDS=2 PAUSE=25
set -uo pipefail
ROUNDS=${ROUNDS:-2}; PAUSE=${PAUSE:-25}
TARGETS=(exam-session-service answer-submission-service auto-grading-service)
PROXY=/api/v1/namespaces/monitoring/services/kps-prometheus:9090/proxy/api/v1/query
log() { echo "[chaos $(date +%T)] $*"; }
active() { kubectl get --raw "$PROXY?query=max(exam_active_sessions)" 2>/dev/null | python3 -c "import json,sys;r=json.load(sys.stdin)['data']['result'];print(int(float(r[0]['value'][1])) if r else 0)"; }
kill_random() {
  local d=$1 pod
  kubectl -n exam-app rollout status "deploy/$d" --timeout=180s >/dev/null 2>&1
  pod=$(kubectl -n exam-app get pods -l "app.kubernetes.io/name=$d" --field-selector=status.phase=Running -o name | shuf -n1)
  [[ -z "$pod" ]] && { log "no running pod for $d"; return; }
  log "kubectl delete $pod ($(kubectl -n exam-app get deploy "$d" -o jsonpath='{.status.readyReplicas}') ready)"
  kubectl -n exam-app delete "$pod" --wait=false >/dev/null
}

events=()
for ((r = 0; r < ROUNDS; r++)); do events+=("${TARGETS[@]}"); done
mapfile -t events < <(printf '%s\n' "${events[@]}" | shuf)
redis_at=$(( ${#events[@]} / 2 ))   # Valkey restart in the middle of the run

for i in "${!events[@]}"; do
  if (( i == redis_at )); then
    before=$(active)
    pod=$(kubectl -n exam-data get pods -l app.kubernetes.io/name=valkey -o name | head -1)
    log "restart Valkey (Redis): kubectl delete $pod — active exam sessions before: $before"
    kubectl -n exam-data delete "$pod" --wait=true >/dev/null
    kubectl -n exam-data rollout status deploy/valkey --timeout=180s >/dev/null 2>&1
    kubectl -n exam-app rollout status deploy/exam-session-service --timeout=120s >/dev/null 2>&1
    sleep 30   # one scrape + the gauge collection after Valkey is back
    log "Valkey back — active exam sessions after: $(active) (AOF: sessions survived if ≈ before)"
    sleep "$PAUSE"
  fi
  kill_random "${events[$i]}"
  sleep "$PAUSE"
done
log "done: ${#events[@]} pod deletions + 1 Valkey restart"
