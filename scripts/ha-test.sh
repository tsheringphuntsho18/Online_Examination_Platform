#!/usr/bin/env bash
# Phase 4 high-availability demonstrations (docs/high-availability.md). Run against the Kind cluster.
#   scripts/ha-test.sh pod-kill    # smoke-k8s while one pod of each critical service is deleted → must pass 40/40
#   scripts/ha-test.sh rollout     # rolling restart of answer-submission during an active exam → no answer lost
#   scripts/ha-test.sh drain [node]# drain a worker during an active exam → PDBs pace/block it, exam keeps working
#   scripts/ha-test.sh spread      # where the critical replicas run (one per worker)
set -uo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=lib/k8s-env.sh
source scripts/lib/k8s-env.sh
CRITICAL=(api-gateway auth-service exam-session-service answer-submission-service)

spread() {
  for d in "${CRITICAL[@]}"; do
    kubectl -n exam-app get pods -l app.kubernetes.io/name=$d -o custom-columns=POD:.metadata.name,NODE:.spec.nodeName,READY:.status.containerStatuses[0].ready --no-headers
  done
  echo; kubectl -n exam-app get pdb
}

case "${1:-}" in
  spread) spread ;;

  pod-kill)
    # Chaos in the background: delete one pod of each critical service (two rounds). Each deletion waits until that
    # service is fully Ready again: "lose one pod at a time" (a PDB guards evictions, not kubectl delete).
    # Foreground: the full smoke test runs back-to-back until the chaos is over; every run must pass.
    done_flag=$(mktemp); rm -f "$done_flag"
    (
      sleep 5
      for round in 1 2; do
        for d in "${CRITICAL[@]}"; do
          kubectl -n exam-app rollout status deploy/$d --timeout=180s >/dev/null 2>&1
          kubectl -n exam-app wait --for=condition=Available deploy/$d --timeout=180s >/dev/null 2>&1
          pod=$(kubectl -n exam-app get pods -l app.kubernetes.io/name=$d --field-selector=status.phase=Running -o jsonpath='{.items[0].metadata.name}')
          echo "    [chaos $(date +%T)] round $round: kubectl delete pod $pod" >&2
          kubectl -n exam-app delete pod "$pod" --wait=false >/dev/null
          sleep 8
        done
      done
      touch "$done_flag"
    ) &
    chaos=$!
    runs=0; rc=0
    while [[ ! -f "$done_flag" ]]; do
      runs=$((runs + 1)); echo "=== smoke run $runs ($(date +%T))"
      out=$(./scripts/smoke-k8s.sh 2>&1); st=$?
      grep -E '✘|passed in|^      ' <<<"$out"
      (( st == 0 )) || { rc=1; echo "    smoke run $runs FAILED (exit $st)"; }
    done
    wait $chaos; rm -f "$done_flag"
    echo; spread
    (( rc == 0 )) && echo "pod-kill: $runs smoke runs, 8 critical pods deleted, no failed request" || echo "pod-kill: FAILED"
    exit $rc
    ;;

  rollout)
    ACTION="kubectl -n exam-app rollout restart deploy/answer-submission-service && kubectl -n exam-app rollout status deploy/answer-submission-service --timeout=300s" \
      exec node scripts/ha-answers.mjs
    ;;

  drain)
    node=${2:-exam-cluster-worker}
    # The app tier moves to the other worker (paced by the PDBs, minAvailable 1); the single-instance data stores on
    # node-bound volumes are protected by their PDBs, so the drain stops there and times out by design.
    ACTION="kubectl drain $node --ignore-daemonsets --delete-emptydir-data --timeout=150s; echo '    drain finished/stopped; PDBs:'; kubectl get pdb -A; kubectl uncordon $node" \
      ACTION_AT=8 AFTER=30 exec node scripts/ha-answers.mjs
    ;;

  *) sed -n '2,7p' "$0"; exit 1 ;;
esac
