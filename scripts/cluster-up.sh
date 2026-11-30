#!/usr/bin/env bash
# Create the local Kind cluster with ingress-nginx and ArgoCD.
# Afterwards the ONLY manual step is:   kubectl apply -f argocd/root-app.yaml
set -euo pipefail
cd "$(dirname "$0")/.."

CLUSTER=exam-cluster
ARGOCD_VERSION=v3.6.1
KEY_DIR="${EXAM_KEY_DIR:-$HOME/.config/exam-platform}"   # sealing key pair lives OUTSIDE Git

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
need() { command -v "$1" >/dev/null || { echo "missing: $1" >&2; exit 1; }; }
need kind; need kubectl; need openssl; need docker

# ---------------------------------------------------------------- preflight (only before the cluster exists:
# afterwards the cluster itself holds 80/443)
kind get clusters 2>/dev/null | grep -qx "$CLUSTER" || for port in 80 443; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Port $port is already in use on this machine (e.g. apache2/nginx). Free it first:" >&2
    echo "  sudo systemctl stop apache2   # or the service holding :$port" >&2
    exit 1
  fi
done

# ---------------------------------------------------------------- cluster
if kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; then
  say "Cluster $CLUSTER already exists"
else
  say "Creating Kind cluster $CLUSTER (1 control-plane + 2 workers)"
  kind create cluster --config infra/kind/cluster.yaml
fi
kubectl config use-context "kind-$CLUSTER" >/dev/null

# ---------------------------------------------------------------- ingress-nginx
say "Installing ingress-nginx (vendored Kind provider manifest, controller v1.15.1 — upstream retired, see docs/decisions.md)"
kubectl apply -f infra/ingress-nginx/deploy-kind-v1.15.1.yaml
kubectl -n ingress-nginx rollout status deployment/ingress-nginx-controller --timeout=600s

# ---------------------------------------------------------------- sealed-secrets key
# The controller (installed later by ArgoCD) adopts an existing key labelled "active", so SealedSecrets
# committed to Git decrypt on every new cluster. Generate the pair once; share the file privately.
scripts/sealing-key.sh
kubectl -n kube-system create secret tls exam-sealed-secrets-key \
  --cert="$KEY_DIR/sealed-secrets.crt" --key="$KEY_DIR/sealed-secrets.key" \
  --dry-run=client -o yaml |
  kubectl label --local -f - sealedsecrets.bitnami.com/sealed-secrets-key=active -o yaml |
  kubectl apply -f -

# ---------------------------------------------------------------- ArgoCD
say "Installing ArgoCD $ARGOCD_VERSION"
kubectl create namespace argocd --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -n argocd --server-side --force-conflicts \
  -f "https://raw.githubusercontent.com/argoproj/argo-cd/${ARGOCD_VERSION}/manifests/install.yaml"
kubectl -n argocd patch configmap argocd-cm --type merge --patch-file infra/argocd/argocd-cm-patch.yaml
# Slow networks: allow 5 min to fetch/render charts (see infra/argocd/argocd-cmd-params-patch.yaml).
kubectl -n argocd patch configmap argocd-cmd-params-cm --type merge --patch-file infra/argocd/argocd-cmd-params-patch.yaml
kubectl -n argocd set env deployment/argocd-repo-server ARGOCD_EXEC_TIMEOUT=5m >/dev/null
# Not needed locally: SSO (dex) and notifications. Saves memory on a laptop.
kubectl -n argocd scale deployment argocd-dex-server argocd-notifications-controller --replicas=0
kubectl -n argocd rollout restart deployment/argocd-repo-server statefulset/argocd-application-controller >/dev/null 2>&1 || true
kubectl -n argocd rollout status deployment/argocd-server --timeout=600s
kubectl -n argocd rollout status deployment/argocd-repo-server --timeout=600s

PASSWORD=$(kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d)

cat <<EOF

$(printf '\033[1;32m')Cluster ready.$(printf '\033[0m')

  Next (the only manual step):   kubectl apply -f argocd/root-app.yaml

  ArgoCD UI:   kubectl -n argocd port-forward svc/argocd-server 8443:443
               open https://localhost:8443   user: admin   password: $PASSWORD

  App URL:     http://exam.local   (add once:  echo "127.0.0.1 exam.local" | sudo tee -a /etc/hosts)
EOF
