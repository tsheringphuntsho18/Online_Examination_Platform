#!/usr/bin/env bash
# Pull images once on the host and import them into every Kind node (slow/flaky networks).
# Works around `kind load` failing with "content digest ... not found" on Docker's containerd image store
# (multi-platform indexes): export only linux/amd64 and import it with ctr.
#   scripts/kind-side-load.sh ghcr.io/cloudnative-pg/cloudnative-pg:1.30.1 quay.io/jetstack/cert-manager-controller:v1.21.3
set -euo pipefail
CLUSTER="${CLUSTER:-exam-cluster}"
PLATFORM="${PLATFORM:-linux/amd64}"
for img in "$@"; do
  docker image inspect "$img" >/dev/null 2>&1 || docker pull -q --platform "$PLATFORM" "$img" >/dev/null
  for node in $(kind get nodes --name "$CLUSTER"); do
    docker save --platform "$PLATFORM" "$img" |
      docker exec -i "$node" ctr --namespace=k8s.io images import --platform "$PLATFORM" --snapshotter=overlayfs - >/dev/null
  done
  echo "side-loaded $img into $(kind get nodes --name "$CLUSTER" | wc -l) nodes"
done
