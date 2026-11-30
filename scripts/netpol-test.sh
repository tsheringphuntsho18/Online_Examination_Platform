#!/usr/bin/env bash
# Prove the Phase 4 NetworkPolicies (charts/platform-policies): real TCP connections from inside the pods,
# each with the expected result. Exit code != 0 if any result differs from the expectation.
#   scripts/netpol-test.sh
set -uo pipefail
APP=exam-app; DATA=exam-data
PG=exam-pg-rw.$DATA.svc.cluster.local; VK=valkey.$DATA.svc.cluster.local; MQ=exam-rabbitmq.$DATA.svc.cluster.local
svc() { echo "$1.$APP.svc.cluster.local"; }
fail=0; n=0

# connect <from-deployment> <host> <port>  → prints OPEN / BLOCKED (TCP connect from inside a pod of that deployment)
connect() {
  kubectl -n $APP exec "deploy/$1" -- node -e "
    const s = require('net').connect({ host: '$2', port: $3, timeout: 3000 });
    s.on('connect', () => { console.log('OPEN'); s.destroy(); process.exit(0); });
    s.on('timeout', () => { console.log('BLOCKED'); process.exit(0); });
    s.on('error', (e) => { console.log(e.code === 'ECONNREFUSED' ? 'REFUSED' : 'BLOCKED'); process.exit(0); });
  " 2>/dev/null || echo ERROR
}

check() { # check <expect OPEN|BLOCKED> <description> <actual>
  n=$((n + 1))
  local mark="ok  "; [[ "$3" == "$1" ]] || { mark="FAIL"; fail=1; }
  printf '%s %-8s %-70s → %s\n' "$mark" "$1" "$2" "$3"
}

echo "NetworkPolicy test (expected → actual)"
echo
echo "Blocked: no policy allows these"
check BLOCKED "api-gateway → postgres:5432          (the gateway owns no database)" "$(connect api-gateway $PG 5432)"
check BLOCKED "exam-session-service → postgres:5432 (state is in Redis only)" "$(connect exam-session-service $PG 5432)"
check BLOCKED "course-service → valkey:6379        (only auth + exam-session use Redis)" "$(connect course-service $VK 6379)"
check BLOCKED "api-gateway → rabbitmq:5672         (the gateway publishes no events)" "$(connect api-gateway $MQ 5672)"
check BLOCKED "notification-service → answer-submission:3000 (not an /internal caller)" "$(connect notification-service "$(svc answer-submission-service)" 3000)"
check BLOCKED "result-service → exam-session-service:3000    (not an /internal caller)" "$(connect result-service "$(svc exam-session-service)" 3000)"
outsider() { # a throwaway pod in another namespace tries the gateway directly, bypassing the Ingress
  kubectl -n default delete pod netpol-outsider --ignore-not-found --wait=true >/dev/null 2>&1
  kubectl -n default run netpol-outsider --restart=Never --image=nginxinc/nginx-unprivileged:1.29-alpine \
    --overrides='{"spec":{"securityContext":{"runAsNonRoot":true,"seccompProfile":{"type":"RuntimeDefault"}},"containers":[{"name":"netpol-outsider","image":"nginxinc/nginx-unprivileged:1.29-alpine","command":["sh","-c","wget -q -T 3 -O /dev/null http://'"$(svc api-gateway)"':3000/healthz && echo OPEN || echo BLOCKED"],"securityContext":{"allowPrivilegeEscalation":false,"capabilities":{"drop":["ALL"]}}}]}}' >/dev/null 2>&1
  kubectl -n default wait --for=jsonpath='{.status.phase}'=Succeeded pod/netpol-outsider --timeout=90s >/dev/null 2>&1
  kubectl -n default logs netpol-outsider 2>/dev/null | tail -1
  kubectl -n default delete pod netpol-outsider --wait=false >/dev/null 2>&1
}
outside=$(outsider)
check BLOCKED "pod in namespace default → api-gateway:3000    (bypassing the Ingress)" "${outside:-ERROR}"

echo
echo "Allowed: the documented paths"
check OPEN "auth-service → valkey:6379" "$(connect auth-service $VK 6379)"
check OPEN "exam-session-service → valkey:6379" "$(connect exam-session-service $VK 6379)"
check OPEN "answer-submission-service → postgres:5432" "$(connect answer-submission-service $PG 5432)"
check OPEN "answer-submission-service → rabbitmq:5672" "$(connect answer-submission-service $MQ 5672)"
check OPEN "exam-session-service → answer-submission-service:3000 (/internal)" "$(connect exam-session-service "$(svc answer-submission-service)" 3000)"
check OPEN "auth-service → user-service:3000 (/internal)" "$(connect auth-service "$(svc user-service)" 3000)"
check OPEN "api-gateway → result-service:3000 (route /api/results)" "$(connect api-gateway "$(svc result-service)" 3000)"
code=$(curl -s -o /dev/null -w '%{http_code}' --cacert "${EXAM_KEY_DIR:-$HOME/.config/exam-platform}/exam-local-ca.crt" https://exam.local/api/auth/config 2>/dev/null)
check OPEN "browser → ingress-nginx → api-gateway (https://exam.local/api/auth/config)" "$([[ $code == 200 ]] && echo OPEN || echo "HTTP $code")"
up=$(kubectl get --raw "/api/v1/namespaces/monitoring/services/kps-prometheus:9090/proxy/api/v1/query?query=count(count%20by%20(service)(up%7Bnamespace%3D%22exam-app%22%7D%3D%3D1))" 2>/dev/null | python3 -c "import json,sys;r=json.load(sys.stdin)['data']['result'];print(r[0]['value'][1] if r else 0)" 2>/dev/null)
check OPEN "prometheus (monitoring) → every service /metrics (services up: ${up:-0}/15)" "$([[ ${up:-0} == 15 ]] && echo OPEN || echo "only ${up:-0}")"

echo
if (( fail )); then echo "FAILED: some results differ from the policy"; exit 1; fi
echo "all $n checks match the NetworkPolicies"
