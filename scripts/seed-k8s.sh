#!/usr/bin/env bash
# Seed demo data into the Kind cluster through the ingress (https://exam.local, Phase 4 TLS).
# Admin password, local CA and Node version: scripts/lib/k8s-env.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=lib/k8s-env.sh
source scripts/lib/k8s-env.sh   # https://exam.local + local CA + admin password
exec node scripts/seed.mjs
