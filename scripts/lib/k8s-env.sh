# Shared environment for the *-k8s.sh scripts (source it). Talks to the cluster through the Ingress over HTTPS:
#  - GATEWAY_URL defaults to https://exam.local (TLS from cert-manager, Phase 4)
#  - Node trusts the cluster's local CA (exported to ~/.config/exam-platform/exam-local-ca.crt)
#  - the bootstrap admin password comes from the local secrets file (scripts/seal-secrets.sh)
#  - Node >= 20 from nvm when the system node is older (scripts use top-level await)
KEY_DIR="${EXAM_KEY_DIR:-$HOME/.config/exam-platform}"
VALUES="$KEY_DIR/secrets.env"
[[ -f "$VALUES" ]] && export BOOTSTRAP_ADMIN_PASSWORD="$(sed -n 's/^BOOTSTRAP_ADMIN_PASSWORD=//p' "$VALUES")"

export GATEWAY_URL="${GATEWAY_URL:-https://exam.local}"
if [[ "$GATEWAY_URL" == https://* ]]; then
  CA="$KEY_DIR/exam-local-ca.crt"
  if kubectl -n cert-manager get secret exam-local-ca -o jsonpath='{.data.tls\.crt}' 2>/dev/null | base64 -d > "$CA.tmp" && [[ -s "$CA.tmp" ]]; then
    mv "$CA.tmp" "$CA"
  else
    rm -f "$CA.tmp"
  fi
  [[ -s "$CA" ]] && export NODE_EXTRA_CA_CERTS="$CA"
fi

if ! getent hosts exam.local >/dev/null; then
  echo 'exam.local does not resolve. Add it once:  echo "127.0.0.1 exam.local" | sudo tee -a /etc/hosts' >&2
  exit 1
fi

node_major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if (( node_major < 20 )) && [[ -d "$HOME/.nvm/versions/node" ]]; then
  newest=$(ls -1 "$HOME/.nvm/versions/node" | sort -V | tail -1)
  export PATH="$HOME/.nvm/versions/node/$newest/bin:$PATH"
fi
