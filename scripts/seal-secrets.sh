#!/usr/bin/env bash
# Generate every Kubernetes secret of the platform and write them ENCRYPTED as SealedSecrets to argocd/secrets/.
# Plain values are kept outside Git in ~/.config/exam-platform/secrets.env (created once with random passwords).
# Sealing uses the public certificate infra/sealed-secrets/pub-cert.pem — no cluster access needed.
#
#   scripts/seal-secrets.sh            # (re)generate argocd/secrets/*.yaml, then commit them
#   FORCE_NEW=1 scripts/seal-secrets.sh  # rotate all passwords (wipe the data volumes too!)
set -euo pipefail
cd "$(dirname "$0")/.."

KEY_DIR="${EXAM_KEY_DIR:-$HOME/.config/exam-platform}"
VALUES="$KEY_DIR/secrets.env"
CERT=infra/sealed-secrets/pub-cert.pem
OUT=argocd/secrets
command -v kubeseal >/dev/null || { echo "kubeseal is required" >&2; exit 1; }
[[ -f "$CERT" ]] || { echo "$CERT missing — run scripts/cluster-up.sh once (it creates the key pair)" >&2; exit 1; }

DBS=(auth user course question exam scheduling submission grading manual_grading result proctoring notification analytics)
declare -A SVC_DB=(
  [auth-service]=auth [user-service]=user [course-service]=course [question-bank-service]=question
  [exam-management-service]=exam [scheduling-service]=scheduling [answer-submission-service]=submission
  [auto-grading-service]=grading [manual-grading-service]=manual_grading [result-service]=result
  [proctoring-service]=proctoring [notification-service]=notification [analytics-audit-service]=analytics
)
SERVICES=(api-gateway auth-service user-service course-service question-bank-service exam-management-service
  scheduling-service exam-session-service answer-submission-service auto-grading-service manual-grading-service
  result-service proctoring-service notification-service analytics-audit-service)

# ---------------------------------------------------------------- plain values (once)
mkdir -p "$KEY_DIR"
if [[ ! -f "$VALUES" || -n "${FORCE_NEW:-}" ]]; then
  gen() { openssl rand -hex 24; }
  {
    echo "# Generated $(date -u +%FT%TZ) by scripts/seal-secrets.sh — never commit this file."
    echo "JWT_SECRET=$(openssl rand -hex 32)"
    echo "BOOTSTRAP_ADMIN_PASSWORD=${BOOTSTRAP_ADMIN_PASSWORD:-Admin#12345}"
    echo "RABBITMQ_USER=exam"
    echo "RABBITMQ_PASSWORD=$(gen)"
    echo "VALKEY_PASSWORD=$(gen)"
    for db in "${DBS[@]}"; do echo "PG_PASSWORD_${db^^}=$(gen)"; done
  } > "$VALUES"
  chmod 600 "$VALUES"
  echo "created $VALUES"
fi
# Values added in later phases are appended to an existing file (existing passwords stay unchanged).
grep -q '^GRAFANA_ADMIN_PASSWORD=' "$VALUES" || echo "GRAFANA_ADMIN_PASSWORD=$(openssl rand -hex 12)" >> "$VALUES"
grep -q '^PG_PASSWORD_BACKUP=' "$VALUES" || echo "PG_PASSWORD_BACKUP=$(openssl rand -hex 24)" >> "$VALUES"
# shellcheck disable=SC1090
source "$VALUES"

PG_HOST=exam-pg-rw.exam-data.svc.cluster.local
MQ_HOST=exam-rabbitmq.exam-data.svc.cluster.local
VK_HOST=valkey.exam-data.svc.cluster.local
AMQP_URL="amqp://${RABBITMQ_USER}:${RABBITMQ_PASSWORD}@${MQ_HOST}:5672"

mkdir -p "$OUT"
rm -f "$OUT"/*.yaml

# seal <namespace> <name> <kubectl create secret args...>   (extra labels via LABELS env)
seal() {
  local ns=$1 name=$2; shift 2
  kubectl create secret "$@" --namespace "$ns" --dry-run=client -o yaml "$name" |
    { if [[ -n "${LABELS:-}" ]]; then kubectl label --local -f - $LABELS -o yaml; else cat; fi; } |
    kubeseal --cert "$CERT" --format yaml > "$OUT/$ns--$name.yaml"
}

# ---------------------------------------------------------------- exam-data
for db in "${DBS[@]}"; do
  var="PG_PASSWORD_${db^^}"
  LABELS="cnpg.io/reload=true" seal exam-data "pg-role-${db//_/-}" generic --type kubernetes.io/basic-auth \
    --from-literal=username="${db}_user" --from-literal=password="${!var}"
done
# Read-only role for the pg_dump CronJob (Phase 4, charts/data/postgres/templates/backup.yaml).
LABELS="cnpg.io/reload=true" seal exam-data pg-role-backup generic --type kubernetes.io/basic-auth \
  --from-literal=username=backup_user --from-literal=password="$PG_PASSWORD_BACKUP"
seal exam-data rabbitmq-default-user generic \
  --from-literal=username="$RABBITMQ_USER" --from-literal=password="$RABBITMQ_PASSWORD" \
  --from-literal=default_user.conf="$(printf 'default_user = %s\ndefault_pass = %s\n' "$RABBITMQ_USER" "$RABBITMQ_PASSWORD")" \
  --from-literal=host="$MQ_HOST" --from-literal=port=5672 --from-literal=provider=rabbitmq --from-literal=type=rabbitmq
seal exam-data valkey-users generic --from-literal=default="$VALKEY_PASSWORD"

# ---------------------------------------------------------------- exam-app (one Secret per service, envFrom)
for svc in "${SERVICES[@]}"; do
  args=()
  db="${SVC_DB[$svc]:-}"
  if [[ -n "$db" ]]; then
    var="PG_PASSWORD_${db^^}"
    args+=(--from-literal=DATABASE_URL="postgres://${db}_user:${!var}@${PG_HOST}:5432/${db}_db")
  fi
  [[ "$svc" != api-gateway ]] && args+=(--from-literal=AMQP_URL="$AMQP_URL")
  [[ "$svc" == api-gateway || "$svc" == auth-service ]] && args+=(--from-literal=JWT_SECRET="$JWT_SECRET")
  [[ "$svc" == auth-service ]] && args+=(--from-literal=REDIS_URL="redis://default:${VALKEY_PASSWORD}@${VK_HOST}:6379/0")
  [[ "$svc" == auth-service ]] && args+=(--from-literal=BOOTSTRAP_ADMIN_PASSWORD="$BOOTSTRAP_ADMIN_PASSWORD")
  [[ "$svc" == exam-session-service ]] && args+=(--from-literal=REDIS_URL="redis://default:${VALKEY_PASSWORD}@${VK_HOST}:6379/1")
  seal exam-app "${svc}-secret" generic "${args[@]}"
done

# ---------------------------------------------------------------- monitoring (Phase 3)
seal monitoring grafana-admin generic --from-literal=admin-user=admin --from-literal=admin-password="$GRAFANA_ADMIN_PASSWORD"

echo "wrote $(ls "$OUT" | wc -l) SealedSecrets to $OUT/ — commit them; the plain values stay in $VALUES"
