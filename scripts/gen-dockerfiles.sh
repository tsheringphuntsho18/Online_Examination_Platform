#!/usr/bin/env sh
# Regenerate services/*/Dockerfile from the shared template.
set -eu
cd "$(dirname "$0")/.."
for dir in services/*/; do
  svc=$(basename "$dir")
  sed "s/__SERVICE__/${svc}/g" scripts/service.Dockerfile.template > "services/${svc}/Dockerfile"
  echo "wrote services/${svc}/Dockerfile"
done
