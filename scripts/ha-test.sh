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
    # Delete one pod of each critical service, twice, while the full smoke test runs.
    (
      sleep 6
      for round in 1 2; do
        for d in "${CRITICAL[@]}"; do
          pod=$(kubectl -n exam-app get pods -l app.kubernetes.io/name=$d -o jsonpath='{.items[0].metadata.name}')
          echo "    [chaos] round $round: kubectl delete pod $pod" >&2
          kubectl -n exam-app delete pod "$pod" --wait=false >/dev/null
          sleep 4
        done
      done
    ) &
    chaos=$!
    ./scripts/smoke-k8s.sh; rc=$?
    wait $chaos
    echo; spread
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
