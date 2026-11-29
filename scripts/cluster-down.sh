#!/usr/bin/env bash
# Delete the local Kind cluster. The Sealed Secrets key pair in ~/.config/exam-platform is kept,
# so `cluster-up.sh` + `kubectl apply -f argocd/root-app.yaml` rebuilds everything from Git.
set -euo pipefail
kind delete cluster --name exam-cluster
