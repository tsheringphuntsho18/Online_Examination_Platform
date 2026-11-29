#!/usr/bin/env bash
# Demo: Postgres data survives deleting the Postgres pod (CloudNativePG reattaches the same PVC).
set -euo pipefail
GW="${GATEWAY_URL:-http://exam.local}"
EMAIL="persist.$(date +%s)@rub.edu.bt"
echo "1) register $EMAIL"
curl -s -X POST "$GW/api/auth/register" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"Persist#123\",\"fullName\":\"Persistence Demo\"}" | grep -o '"email":"[^"]*"'
echo "2) Postgres pod + volume before:"
kubectl -n exam-data get pod exam-pg-1 -o jsonpath='   pod={.metadata.name} uid={.metadata.uid} started={.status.startTime}{"\n"}'
kubectl -n exam-data get pvc exam-pg-1 -o jsonpath='   pvc={.metadata.name} volume={.spec.volumeName}{"\n"}'
echo "3) delete the Postgres pod"
kubectl -n exam-data delete pod exam-pg-1
until kubectl -n exam-data get pod exam-pg-1 >/dev/null 2>&1; do sleep 1; done
kubectl -n exam-data wait --for=condition=Ready pod/exam-pg-1 --timeout=300s
kubectl -n exam-data get pod exam-pg-1 -o jsonpath='   NEW pod uid={.metadata.uid} started={.status.startTime}{"\n"}'
kubectl -n exam-data get pvc exam-pg-1 -o jsonpath='   same pvc={.metadata.name} volume={.spec.volumeName}{"\n"}'
echo "4) log in as the user created before the deletion"
for i in $(seq 1 40); do
  if curl -s -X POST "$GW/api/auth/login" -H 'content-type: application/json' \
       -d "{\"email\":\"$EMAIL\",\"password\":\"Persist#123\"}" | grep -q accessToken; then
    echo "   login OK -> data survived the pod deletion"; exit 0; fi
  sleep 3
done
echo "   login FAILED"; exit 1
