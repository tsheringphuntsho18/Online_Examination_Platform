#!/usr/bin/env bash
# Create (once) the Sealed Secrets key pair OUTSIDE Git and copy its public half into the repo.
# The private key (~/.config/exam-platform/sealed-secrets.key) must be shared privately with teammates;
# cluster-up.sh loads it into every new cluster so committed SealedSecrets always decrypt.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY_DIR="${EXAM_KEY_DIR:-$HOME/.config/exam-platform}"
mkdir -p "$KEY_DIR"
if [[ ! -f "$KEY_DIR/sealed-secrets.key" ]]; then
  openssl req -x509 -days 3650 -nodes -newkey rsa:4096 \
    -keyout "$KEY_DIR/sealed-secrets.key" -out "$KEY_DIR/sealed-secrets.crt" \
    -subj "/CN=sealed-secret/O=exam-platform" 2>/dev/null
  chmod 600 "$KEY_DIR/sealed-secrets.key"
  echo "generated sealing key pair in $KEY_DIR"
fi
mkdir -p infra/sealed-secrets
cp "$KEY_DIR/sealed-secrets.crt" infra/sealed-secrets/pub-cert.pem
