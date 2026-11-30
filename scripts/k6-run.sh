#!/usr/bin/env bash
# Phase 5: run the k6 exam journey in-cluster at a given number of virtual students and keep the evidence.
#   scripts/k6-run.sh 100|250|500        (make load-100 | load-250 | load-500)
#   CHAOS=1 scripts/k6-run.sh 500        also run scripts/chaos.sh during the test (Phase 5.4)
#   DURATION=8 START_SECONDS=60 SAVE_EVERY=10   exam minutes, start-surge seconds, autosave interval
# Steps: seed a fresh exam window → ConfigMaps (script + seed) → Job in namespace load-test → stream the output →
# results in load-tests/results/<testid>/ → zero-lost-submissions check in Postgres → capacity report from Prometheus.
set -uo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=lib/k8s-env.sh
source scripts/lib/k8s-env.sh
VUS=${1:?usage: k6-run.sh <vus>}
DURATION=${DURATION:-8}; START_SECONDS=${START_SECONDS:-60}; SAVE_EVERY=${SAVE_EVERY:-10}
TESTID="load-${VUS}-$(date +%Y%m%d-%H%M%S)${CHAOS:+-chaos}"
JOB="k6-${TESTID#load-}"; JOB=${JOB//_/-}
OUT="load-tests/results/$TESTID"; mkdir -p "$OUT"
log() { echo "[$(date +%T)] $*"; }

log "1/6 seed: 500 students, exam window opening now ($DURATION-minute attempts)"
node scripts/seed-load.js --open-at now --window 30 --duration "$DURATION" --students 500 | tail -3 || exit 1
jq "del(.password)" load-tests/.seed.json > "$OUT/seed.json"
SCHEDULE=$(jq -r .scheduleId load-tests/.seed.json)

log "2/6 ConfigMaps: k6 script + seed data"
kubectl -n load-test create configmap k6-scripts --from-file=load-tests/exam-journey.js --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl -n load-test create configmap "k6-seed-$TESTID" --from-file=seed.json=load-tests/.seed.json --dry-run=client -o yaml | kubectl apply -f - >/dev/null

log "3/6 k6 Job $JOB ($VUS VUs) — testid $TESTID"
INGRESS_IP=$(kubectl -n ingress-nginx get svc ingress-nginx-controller -o jsonpath='{.spec.clusterIP}')
export JOB TESTID VUS START_SECONDS SAVE_EVERY INGRESS_IP
envsubst < load-tests/k6-job.yaml | kubectl apply -f - >/dev/null || exit 1
START_TS=$(date +%s)
echo "$START_TS" > "$OUT/started_at"

if [[ -n "${CHAOS:-}" ]]; then
  log "chaos: scripts/chaos.sh in the background (log: $OUT/chaos.log)"
  ( sleep 90; ./scripts/chaos.sh ) > "$OUT/chaos.log" 2>&1 &
  CHAOS_PID=$!
fi

kubectl -n load-test wait --for=condition=Ready pod -l job-name="$JOB" --timeout=300s >/dev/null
log "4/6 running (~$((DURATION + 3)) min) — Grafana: Exam Platform – Application → row \"Load test (k6)\", testid $TESTID"
kubectl -n load-test logs -f "job/$JOB" > "$OUT/k6.log" 2>&1 &
LOGS_PID=$!
deadline=$(( $(date +%s) + (DURATION + 10) * 60 ))
until [[ -n "$(kubectl -n load-test get job "$JOB" -o jsonpath='{.status.succeeded}{.status.failed}' 2>/dev/null)" ]] || (( $(date +%s) > deadline )); do sleep 10; done
sleep 3; kill $LOGS_PID 2>/dev/null; wait $LOGS_PID 2>/dev/null
END_TS=$(date +%s); echo "$END_TS" > "$OUT/ended_at"
[[ -n "${CHAOS_PID:-}" ]] && wait "$CHAOS_PID"
JOB_OK=$(kubectl -n load-test get job "$JOB" -o jsonpath='{.status.succeeded}')

log "5/6 results → $OUT"
sed -n '/=====K6-SUMMARY-JSON=====/,/=====END-K6-SUMMARY=====/p' "$OUT/k6.log" | sed '1d;$d' > "$OUT/k6-summary.json"
sed -n '1,/=====K6-SUMMARY-JSON=====/p' "$OUT/k6.log" | sed '$d' | grep -vE '^\s*$|running \(|default \[|^time=' | tail -30 > "$OUT/k6-summary.txt"
cat "$OUT/k6-summary.txt"

log "6/6 zero lost submissions? (Postgres submission_db vs k6)"
SUBMITS_OK=$(jq -r '.metrics.submits_ok.values.count // 0' "$OUT/k6-summary.json" 2>/dev/null || echo 0)
read -r STARTED BY_STUDENT BY_DEADLINE IN_PROGRESS ANSWERS < <(kubectl -n exam-data exec exam-pg-1 -c postgres -- psql -d submission_db -tA -F' ' -c "
  SELECT count(*), count(*) FILTER (WHERE status='submitted' AND submit_reason='student'),
         count(*) FILTER (WHERE status='submitted' AND submit_reason='deadline'), count(*) FILTER (WHERE status='in_progress'),
         (SELECT count(*) FROM answers a JOIN submissions s USING (attempt_id) WHERE s.schedule_id='$SCHEDULE')
  FROM submissions WHERE schedule_id='$SCHEDULE'")
# lost = acknowledged by the API (k6 got 200/202) but not in the database. The opposite (stored, but the response
# timed out at the client) is not a loss: the student's submit was saved; the page would show it on reload.
LOST=$(( SUBMITS_OK > BY_STUDENT ? SUBMITS_OK - BY_STUDENT : 0 ))
UNACKED=$(( BY_STUDENT > SUBMITS_OK ? BY_STUDENT - SUBMITS_OK : 0 ))
{
  echo "attempts started: $STARTED   submitted by student: $BY_STUDENT   auto-submitted at deadline: $BY_DEADLINE   still in progress: $IN_PROGRESS"
  echo "answers stored: $ANSWERS"
  echo "k6 submits_ok: $SUBMITS_OK   stored but response lost (client time-out): $UNACKED   →   lost submissions: $LOST"
} | tee "$OUT/db-check.txt"

python3 scripts/capacity-report.py "$OUT" "$START_TS" "$END_TS" "$VUS" > "$OUT/capacity.md" 2>"$OUT/capacity.err" && cat "$OUT/capacity.md" | head -40
kubectl -n load-test delete configmap "k6-seed-$TESTID" >/dev/null 2>&1

if [[ "$JOB_OK" == 1 && "$LOST" == 0 ]]; then log "PASS: thresholds met, no lost submissions ($OUT)"; exit 0; fi
log "FAIL: k6 thresholds $([[ "$JOB_OK" == 1 ]] && echo met || echo NOT met), lost submissions $LOST ($OUT)"; exit 1
