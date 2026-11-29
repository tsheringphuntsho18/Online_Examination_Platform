#!/usr/bin/env bash
# Scaffold charts/services/<service> (Chart.yaml, values.yaml, templates/all.yaml) on top of exam-lib.
# Usage: scripts/gen-chart.sh course-service      (does not overwrite an existing values.yaml)
set -euo pipefail
cd "$(dirname "$0")/.."
svc="$1"
dir="charts/services/$svc"
mkdir -p "$dir/templates"

cat > "$dir/Chart.yaml" <<EOF
apiVersion: v2
name: $svc
description: $svc of the Online Examination Platform (templates come from exam-lib)
type: application
version: 0.1.0
appVersion: "1.0.0"
dependencies:
  - name: exam-lib
    version: 0.1.0
    repository: file://../../exam-lib
EOF

echo '{{ include "exam-lib.all" . }}' > "$dir/templates/all.yaml"

if [[ ! -f "$dir/values.yaml" ]]; then
  cat > "$dir/values.yaml" <<EOF
# $svc — only image, replicas, port, env, resources and feature flags live here.
# Everything else comes from charts/exam-lib. CI rewrites image.tag on every build.
image:
  repository: ghcr.io/tsheringphuntsho18/online_examination_platform/$svc
  tag: bootstrap
  pullPolicy: IfNotPresent
replicaCount: 1
port: 3000

# Non-secret settings (merged over the common env). Secrets come from the "$svc-secret" SealedSecret.
env: {}

resources:
  requests: { cpu: 50m, memory: 128Mi }
  limits: { cpu: 250m, memory: 256Mi }

ingress:
  enabled: false
hpa:
  enabled: false
serviceMonitor:
  enabled: false
pdb:
  enabled: false
EOF
fi
echo "chart: $dir"
