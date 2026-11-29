#!/usr/bin/env bash
# Offline development: build images locally and load them into the Kind cluster, so no registry is needed.
# By default each image gets the tag its chart currently points at (charts/services/<svc>/values.yaml → image.tag),
# so the Deployment ArgoCD rolls out finds the image locally (imagePullPolicy: IfNotPresent).
#   make kind-load                    # all services + frontend
#   make kind-load SERVICES="auth-service api-gateway" TAG=dev
set -euo pipefail
cd "$(dirname "$0")/.."
CLUSTER=exam-cluster
PREFIX=ghcr.io/tsheringphuntsho18/online_examination_platform
SERVICES="${SERVICES:-$(ls services) frontend}"

for svc in $SERVICES; do
  if [[ "$svc" == frontend ]]; then file=frontend/Dockerfile; values=charts/frontend/values.yaml
  else file=services/$svc/Dockerfile; values=charts/services/$svc/values.yaml; fi
  tag="${TAG:-$( [[ -f "$values" ]] && sed -nE 's/^  tag: *"?([^"]+)"?.*/\1/p' "$values" | head -1 || true)}"
  tag="${tag:-dev}"
  echo "==> $svc → $PREFIX/$svc:$tag"
  docker build -q -f "$file" -t "$PREFIX/$svc:$tag" . >/dev/null
  kind load docker-image "$PREFIX/$svc:$tag" --name "$CLUSTER" >/dev/null
done
echo "loaded into kind cluster $CLUSTER"
