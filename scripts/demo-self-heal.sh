#!/usr/bin/env bash
# Demo: a manual change to a Deployment is reverted by ArgoCD (selfHeal) back to what Git says.
set -euo pipefail
DEPLOY="${1:-auth-service}"
ns=exam-app
echo "Git says:  replicas=$(kubectl -n $ns get deploy "$DEPLOY" -o jsonpath='{.spec.replicas}')"
kubectl -n $ns scale deploy/"$DEPLOY" --replicas=3
start=$(date +%s)
echo "$(date +%T)  manual change: replicas=3"
for _ in $(seq 1 60); do
  r=$(kubectl -n $ns get deploy "$DEPLOY" -o jsonpath='{.spec.replicas}')
  if [[ "$r" == 1 ]]; then echo "$(date +%T)  ArgoCD self-heal reverted it: replicas=$r  (after $(( $(date +%s) - start ))s)"; break; fi
  sleep 1
done
kubectl -n argocd get application "$DEPLOY" -o jsonpath='{"last sync: "}{.status.operationState.operation.initiatedBy}{" -> "}{.status.operationState.phase}{" ("}{.status.operationState.message}{")\n"}'
