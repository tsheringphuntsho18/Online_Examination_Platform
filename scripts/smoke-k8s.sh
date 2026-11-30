#!/usr/bin/env bash
# Run the Phase 1 end-to-end smoke test against the Kind cluster through the ingress (https://exam.local, Phase 4 TLS).
# Admin password, local CA and Node version: scripts/lib/k8s-env.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=lib/k8s-env.sh
source scripts/lib/k8s-env.sh   # https://exam.local + local CA + admin password
# Phase 3: services export traces to the OpenTelemetry Collector, so audit entries carry trace ids again
# (EXPECT_TRACES=false skips that check, e.g. on a cluster without the monitoring stack).
export EXPECT_TRACES="${EXPECT_TRACES:-true}"
exec node scripts/smoke.mjs
