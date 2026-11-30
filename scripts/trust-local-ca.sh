#!/usr/bin/env bash
# Export the cluster's local CA (cert-manager secret cert-manager/exam-local-ca) and trust it, so browsers accept
# https://exam.local without a warning. Run it again after a new cluster (cluster-up creates a new CA).
#   scripts/trust-local-ca.sh            # export + add to your user's Chrome/Chromium/Firefox NSS store (needs certutil)
#   SYSTEM=1 scripts/trust-local-ca.sh   # also add to the OS trust store (sudo; curl/wget then trust it too)
set -euo pipefail
KEY_DIR="${EXAM_KEY_DIR:-$HOME/.config/exam-platform}"
CA="$KEY_DIR/exam-local-ca.crt"
NAME="DSO202 Exam Platform Local CA"
mkdir -p "$KEY_DIR"
kubectl -n cert-manager get secret exam-local-ca -o jsonpath='{.data.tls\.crt}' | base64 -d > "$CA"
openssl x509 -in "$CA" -noout -subject -enddate
echo "exported $CA"

if command -v certutil >/dev/null; then
  # Chrome/Chromium (Linux) use ~/.pki/nssdb; Firefox profiles have their own cert9.db.
  mkdir -p "$HOME/.pki/nssdb"
  [[ -f "$HOME/.pki/nssdb/cert9.db" ]] || certutil -d "sql:$HOME/.pki/nssdb" -N --empty-password
  for db in "$HOME/.pki/nssdb" $(find "$HOME/.mozilla/firefox" "$HOME/snap/firefox/common/.mozilla/firefox" -name cert9.db -printf '%h\n' 2>/dev/null); do
    certutil -d "sql:$db" -D -n "$NAME" 2>/dev/null || true
    certutil -d "sql:$db" -A -t "C,," -n "$NAME" -i "$CA" && echo "trusted in $db"
  done
else
  echo "certutil not found (sudo apt install libnss3-tools) — import $CA in the browser's certificate settings instead"
fi

if [[ -n "${SYSTEM:-}" ]]; then
  sudo cp "$CA" /usr/local/share/ca-certificates/exam-local-ca.crt
  sudo update-ca-certificates
fi
echo "Restart the browser, then open https://exam.local"
