#!/usr/bin/env bash
# Regenerate charts/exam-platform/Chart.yaml from the charts that exist (umbrella chart, for `helm install`
# without ArgoCD and for documentation). ArgoCD itself deploys each service chart separately.
set -euo pipefail
cd "$(dirname "$0")/.."
out=charts/exam-platform/Chart.yaml
mkdir -p charts/exam-platform
{
  cat <<HDR
apiVersion: v2
name: exam-platform
description: Umbrella chart — every service + the frontend (data layer and operators are separate, see argocd/infra)
type: application
version: 0.1.0
dependencies:
HDR
  for d in charts/services/*/ charts/frontend/; do
    [[ -f "$d/Chart.yaml" ]] || continue
    n=$(basename "$d"); rel=${d#charts/}; rel=${rel%/}
    printf '  - name: %s\n    version: 0.1.0\n    repository: file://../%s\n    condition: %s.enabled\n' "$n" "$rel" "$n"
  done
} > "$out"
echo "wrote $out"
