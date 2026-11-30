# Security (Phase 4)

Configuration from proposal §5.6, applied through Git and ArgoCD: namespaces, RBAC and service accounts, NetworkPolicies,
TLS at the Ingress, Pod Security Admission, resource quotas (see [high-availability.md](high-availability.md#capacity)),
and secrets that never appear in plain text in Git.

## Namespaces

| Namespace | Contents | Pod Security (enforce) |
|---|---|---|
| `exam-app` | 15 services + frontend | **restricted** |
| `exam-data` | PostgreSQL (CNPG), RabbitMQ, Valkey, pg-backup CronJob | **restricted** |
| `monitoring` | Prometheus, Alertmanager, Grafana, Loki, Alloy, OTel Collector, Jaeger, adapter | **privileged**, warn + audit **restricted** |

`restricted` was checked first with a server-side dry run (`kubectl label --dry-run=server ns exam-app
pod-security.kubernetes.io/enforce=restricted`); no existing pod violated it. Our pods run as a numeric non-root user,
with `seccompProfile: RuntimeDefault`, `allowPrivilegeEscalation: false`, all capabilities dropped and a read-only root
filesystem. **monitoring cannot be restricted or baseline:** node-exporter needs the host network and PID namespaces
and hostPorts, and Alloy needs a `hostPath` (`/var/log/pods`) to read container logs. Both are forbidden by `baseline`.
`warn`/`audit` stay at `restricted`, so any new violation in that namespace is still reported. Labels:
`infra/namespaces/namespaces.yaml`.

## RBAC and service accounts

- **Every service has its own ServiceAccount** (`exam-lib`) with `automountServiceAccountToken: false` on both the
  ServiceAccount and the pod. None of the services calls the Kubernetes API, so no pod in `exam-app` has a token
  (`kubectl -n exam-app get pods -o jsonpath='{..automountServiceAccountToken}'` → all `false`). They have no Roles.
- **Components that do need the API keep only what their chart needs:**

| Component | Access | Why |
|---|---|---|
| OTel Collector | ClusterRole: get/list/watch pods, namespaces, replicasets | `k8sattributes` adds pod/deployment names to spans |
| Prometheus Adapter | read namespaces/pods/services/configmaps; `system:auth-delegator`; `extension-apiserver-authentication-reader` | serves `custom.metrics.k8s.io` / `external.metrics.k8s.io` as an aggregated API |
| Prometheus | read nodes, services, endpoints(slices), pods, ingresses; `/metrics` | service discovery for scraping |
| Alloy | **narrowed**: get/list/watch pods only (the chart default also reads Secrets, ConfigMaps, nodes, events …) | pod discovery for log tailing |
| Grafana sidecars | **narrowed**: a Role in `monitoring` (the chart default is a cluster-wide Secret/ConfigMap reader) | load dashboards and data sources from labelled ConfigMaps |
| ArgoCD | cluster-wide (stock install) | it applies every manifest, including CRDs and cluster-scoped objects; it is the deployment mechanism. The AppProject `exam` limits which repos and namespaces Applications may use. |

- **Read-only access for team members**: Role + RoleBinding `exam-viewer` in `exam-app`, `exam-data` and `monitoring`
  (`charts/platform-policies/templates/rbac-viewer.yaml`), bound to the group `exam-viewers`. They can get/list/watch
  workloads, pods and logs, events, HPAs, PDBs, NetworkPolicies and ServiceMonitors, but not Secrets, not exec or
  port-forward, and they can change nothing:

```bash
kubectl auth can-i list pods -n exam-app --as=alice --as-group=exam-viewers       # yes
kubectl auth can-i get pods/log -n exam-app --as=alice --as-group=exam-viewers    # yes
kubectl auth can-i get secrets -n exam-app --as=alice --as-group=exam-viewers     # no
kubectl auth can-i delete pods -n exam-app --as=alice --as-group=exam-viewers     # no
```

## NetworkPolicies

**Enforcement on Kind:** Kind's default CNI, kindnet, enforces NetworkPolicy since Kind v0.24 through the bundled
kube-network-policies. Tested on our Kind v0.32 (Kubernetes 1.36) before writing any policy: in a throwaway
namespace, a request was allowed, then blocked after a default-deny policy, and kubelet readiness probes kept working.
**So no switch to Calico was needed**, and `cluster-up.sh` is unchanged.

Policies: `charts/platform-policies` (ArgoCD app `platform-policies`). Every allowed path is listed in its
`values.yaml`. The caller lists were derived from the code (`http.to(config.*_SERVICE_URL)` in each `app.js`) and match
[api.md](api.md).

```
default-deny ingress in exam-app and exam-data, then:

ingress-nginx ──► api-gateway:3000, frontend:8080          (frontend ──► api-gateway too)
api-gateway   ──► every public service:3000                (routes in services/api-gateway/src/routes/table.js)
/internal calls (callee ◄── callers):
  user-service              ◄── auth, course, manual-grading, notification, proctoring, result
  course-service            ◄── exam-management, scheduling
  question-bank-service     ◄── exam-management
  exam-management-service   ◄── auto-grading, exam-session, scheduling
  scheduling-service        ◄── exam-session
  exam-session-service      ◄── answer-submission, proctoring
  answer-submission-service ◄── exam-session
data stores (exam-data):
  postgres:5432  ◄── the 13 services with a database, pg-backup job; cnpg-system operator (8000, 5432)
  valkey:6379    ◄── auth-service, exam-session-service
  rabbitmq:5672  ◄── the 14 services that publish/consume events (not the gateway); rabbitmq-system operator (15672)
monitoring/prometheus ──► every service :3000/metrics, postgres :9187, rabbitmq :15692, valkey exporter :9121
```

- **Per-database ownership** is enforced by PostgreSQL itself: each service logs in as `<svc>_user`, which owns only
  `<svc>_db`. NetworkPolicy works at IP and port level, and all 13 databases live in one Postgres instance, so the
  policy allows "services with a database", not "this database".
- **Services → OTel Collector**: the collector runs in `monitoring`, which has no default-deny (chart-managed
  components), and our policies restrict ingress only. Spans from every service reach it on 4318.
- **Egress is not restricted**: DNS, the collector and the stores all work. Ingress rules alone already block every
  unlisted path into the platform.

**Test:** `scripts/netpol-test.sh` makes real TCP connections from inside the pods (`kubectl exec … node -e net.connect`)
and checks each result against the expectation:

| Expected | Path |
|---|---|
| BLOCKED | api-gateway → postgres (no database); exam-session → postgres (Redis only); course-service → valkey; api-gateway → rabbitmq; notification → answer-submission:3000 and result → exam-session:3000 (not /internal callers); a pod in `default` → api-gateway:3000 (bypassing the Ingress) |
| OPEN | auth and exam-session → valkey; answer-submission → postgres and rabbitmq; exam-session → answer-submission; auth → user; api-gateway → result; browser → ingress → gateway over HTTPS; Prometheus → all 15 services |

## TLS at the Ingress

cert-manager (installed in Phase 2 via ArgoCD) issues the certificate. Manifests are in `infra/tls/` (ArgoCD app `tls`):

```
ClusterIssuer selfsigned-bootstrap ─► Certificate exam-local-ca (isCA, ECDSA P-256, 10 y, secret cert-manager/exam-local-ca)
ClusterIssuer exam-local-ca (CA)   ─► Certificate exam-local  (exam.local, 90 d, renewed 30 d before expiry,
                                                               secret exam-app/exam-local-tls)
Ingress api-gateway (/api) + frontend (/)  tls: exam-local-tls   → ingress-nginx redirects HTTP → HTTPS (308)
```

A local CA (not a self-signed leaf) means you trust **one** certificate, and every certificate it issues is trusted:

```bash
scripts/trust-local-ca.sh          # exports ~/.config/exam-platform/exam-local-ca.crt, adds it to Chrome/Firefox (certutil)
SYSTEM=1 scripts/trust-local-ca.sh # also the OS store (curl, wget)
curl --cacert ~/.config/exam-platform/exam-local-ca.crt https://exam.local/api/auth/config
```

`smoke-k8s.sh`, `seed-k8s.sh`, `load-k8s.sh` and `ha-test.sh` use `https://exam.local` and trust the CA through
`NODE_EXTRA_CA_CERTS` (`scripts/lib/k8s-env.sh`). A new cluster gets a new CA, so run `trust-local-ca.sh` again.
Production would use a public ACME issuer (Let's Encrypt) and a real domain.

## Secrets

Unchanged from Phase 2: only SealedSecrets are in Git (`argocd/secrets/`). The sealing key and the plain values live
outside Git in `~/.config/exam-platform/`. Phase 4 added `pg-role-backup` (the read-only backup role). Pods receive
secrets as environment variables through `envFrom`, and nothing is logged (pino redaction of passwords and tokens).
