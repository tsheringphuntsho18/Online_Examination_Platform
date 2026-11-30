# High availability and capacity (Phase 4)

Goal: an exam keeps working when a pod or a worker node fails or is drained. Everything below is configured in
Helm values and applied by ArgoCD. The tests are scripted (`scripts/ha-test.sh`, `scripts/ha-answers.mjs`).
**Honest scope:** the application tier is highly available on the two Kind workers. The data layer is
**single-instance** on Kind. It is durable (PVCs, AOF, durable queues, backups) but not replicated. See
[Data layer](#data-layer) for what production would change.

## Critical services

| Service | Replicas | Spread | PDB | Why critical |
|---|---|---|---|---|
| api-gateway | 2 (Phase 5: HPA 2–4 on CPU) | anti-affinity (preferred) + topologySpread, 1 per worker | minAvailable 1 | every request |
| auth-service | 2 | same | minAvailable 1 | login, token refresh |
| exam-session-service | HPA 2–10 | same | minAvailable 1 | start/resume exam, server clock |
| answer-submission-service | HPA 2–8 | same | minAvailable 1 | autosave, final submit |
| other 11 services, frontend | 1 | anti-affinity (preferred) | – | not on the in-exam path; 1 replica fits the 8 GB laptop (2 in production) |

From `exam-lib` (`charts/exam-lib/templates/_workload.tpl`, flags in each service's `values.yaml`):

- **`topologySpreadConstraints`** (`topologySpread: true`): `maxSkew: 1` on `kubernetes.io/hostname`,
  `whenUnsatisfiable: DoNotSchedule`, `nodeTaintsPolicy: Honor`, `matchLabelKeys: [pod-template-hash]`. The tainted
  control-plane and a cordoned node are not counted as empty domains, so a drain can still move pods. Each rollout
  spreads its own ReplicaSet.
- **`podAntiAffinity`**: preferred, by hostname, on every service.
- **PDB** (`pdb.enabled`): `minAvailable: 1`. A drain or an eviction never takes the last replica.
- **Rolling update**: `maxUnavailable: 0`, `maxSurge: 1`. The old pod leaves only after its replacement is Ready.
- **Keep-alive race at the gateway**: a pod in graceful shutdown closes its idle keep-alive connections. If the
  gateway sends a request on such a pooled socket at that instant, the socket is reset before the request is read.
  The proxy (`services/api-gateway/src/routes/proxy.js`) buffers the body and re-sends once on a new connection (only
  for a reset **reused** socket, so nothing is processed twice). Without it, the rollout test saw 3 × 503 in 2 000
  saves (clients retried them).
- **Shutdown**: `preStop: sleep 10`, so the endpoints drop the pod before SIGTERM (5 s was too short during a drain on a busy node). Then the server stops accepting,
  finishes in-flight requests, messages and jobs, closes AMQP/DB/Redis and flushes traces (`packages/common/src/service.js`,
  ≤ 10 s). `terminationGracePeriodSeconds: 30`.

### Probes

| Probe | Endpoint | Behaviour |
|---|---|---|
| startup | `/healthz`, every 2 s, up to 3 min | boot time (OpenTelemetry SDK + migrations on a busy node) |
| liveness | `/healthz`, 10 s × 3 | **process only**: answers as long as the event loop runs. It never checks Postgres/Redis/RabbitMQ, so a database outage does **not** restart pods (`packages/common/src/health.js`). |
| readiness | `/readyz`, 5 s × 3 | own dependencies: Postgres `SELECT 1` + migrations applied, Redis `PING`, AMQP channel open. Also 503 while shutting down. A pod whose store is down stops receiving traffic and comes back when it recovers. |

Verified in Phase 3: fencing Postgres made the services unready (not restarted), and they became ready again by themselves.

## The exam path under pod loss

| Requirement | How |
|---|---|
| Autosave is durable before success | `PUT /api/submissions/:id/answers[/:q]` commits a Postgres transaction (upsert per question) **before** responding. A 200 means it is on disk. |
| Exam Session state only in Redis | Attempts, deadlines and the active-attempt index live in Valkey (AOF on). Any exam-session replica can serve any student, and a pod can be killed at any time. |
| Final submit is idempotent | `POST /submit` locks the row `FOR UPDATE`. A retry gets **the same submission** (same `submittedAt`, `submitReason`) with `alreadySubmitted: true` (200 instead of 202). Events carry a stable id (`submission-finalized-<attemptId>`), so consumers dedupe. |
| Deadline is enforced server-side | The answer-submission sweeper (`FOR UPDATE SKIP LOCKED`, on every replica) submits the saved answers of expired attempts, even if no browser is connected. |
| The frontend retries | `ExamPage.jsx`: 800 ms debounce, 10 s flush, flush on unload. A failed save is **retried with exponential backoff** (1 s, 2 s, 4 s … 15 s). The status shows *Saving… / All changes saved / Not saved — retrying / Offline — answers kept on this device*. |

## Data layer

| Store | On Kind (now) | Durability | Production |
|---|---|---|---|
| PostgreSQL (CloudNativePG `exam-pg`) | 1 instance, 2 Gi PVC (local-path, bound to one node) | WAL on the PVC; **daily `pg_dump` CronJob** to PVC `pg-backups` (all 13 service DBs, last 7 runs) | 3 instances (1 primary + 2 sync/async standbys across zones), automatic failover by the operator, WAL archiving + base backups to object storage (Barman Cloud) for point-in-time recovery |
| Valkey (Redis) | 1 pod, 1 Gi PVC | **AOF** (`appendonly yes`, `appendfsync everysec`: ≤ 1 s of writes lost) + RDB snapshots | Valkey/Redis with replicas + Sentinel (or a managed service). Sessions survive a primary loss. |
| RabbitMQ (Cluster Operator) | 1 node, 1 Gi PVC | durable exchange and queues, **persistent** messages, publisher confirms, transactional outbox in the services | 3-node cluster with **quorum queues** (Raft-replicated) |

PDBs `exam-pg-primary` (from CloudNativePG), `valkey` and `exam-rabbitmq` (`charts/platform-policies`) stop a drain at the
data stores. On Kind their volumes are node-bound, so an evicted pod could not start elsewhere.

### Backup and restore

```bash
kubectl -n exam-data create job --from=cronjob/pg-backup pg-backup-manual-$(date +%s)   # back up now
kubectl -n exam-data logs -l job-name=<that job> -f                                      # "dumped auth_db (…)" × 13
# restore one database (from a pod that mounts the PVC, e.g. a debug copy of the job):
pg_restore -h exam-pg-rw -U <svc>_user -d <svc>_db --clean --if-exists /backups/<run>/<svc>_db.dump
```

The job logs in as `backup_user`, a CNPG managed role in `pg_read_all_data` (read-only, password from the
SealedSecret `pg-role-backup`). It runs as the image's postgres user with a read-only root filesystem.

## Demonstrations

| Check | Command | Expected |
|---|---|---|
| Replicas on different workers | `scripts/ha-test.sh spread` (or `kubectl get pods -o wide -n exam-app`) | each critical service: one pod on `exam-cluster-worker`, one on `exam-cluster-worker2` |
| Pod deletion during the smoke test | `scripts/ha-test.sh pod-kill` | one pod of each critical service deleted twice during the run; smoke 40/40 |
| Rolling restart during an exam | `scripts/ha-test.sh rollout` | answer-submission restarts while students autosave; 0 acknowledged answers lost, 0 failed saves |
| Drain a worker during an exam | `scripts/ha-test.sh drain exam-cluster-worker` | app pods evicted at the pace the PDBs allow; the drain stops at the data-store PDBs (by design); autosaves keep succeeding; the node is uncordoned at the end |

Results are recorded in the [Results](#results) section and in the screenshots `screenshots/p4-*`.

## Capacity

Quotas fit the HPA maximums from Phase 3 **plus** one rolling-update surge pod per Deployment, so an HPA can always add
pods, even during a rollout (`infra/namespaces/quotas.yaml`).

| exam-app | Pods | CPU req | Mem req | CPU limit | Mem limit |
|---|---|---|---|---|---|
| Services at HPA max: gateway 2, auth 2, exam-session 10, answer-submission 8, auto-grading 6, 10 others × 1 | 38 | 38 × 50m | 38 × 128Mi | 38 × 500m | 38 × 256Mi |
| One surge pod per Deployment | 15 | 15 × 50m | 15 × 128Mi | 15 × 500m | 15 × 256Mi |
| Frontend (+ surge) | 2 | 2 × 10m | 2 × 32Mi | 2 × 100m | 2 × 64Mi |
| **Total → quota** | 55 → **60** | 2.67 → **3** | 6 848Mi → **7Gi** | 26.7 → **28** | 13 696Mi → **14Gi** |
| Phase 5: gateway HPA max 4, auth limit 1 core | 57 → **64** | 2.77 → **3** | 7 104Mi → **7.5Gi** | 28.7 → **32** | 14 208Mi → **15Gi** |

| Namespace | Pods | CPU req | Mem req | CPU limit | Mem limit | Storage |
|---|---|---|---|---|---|---|
| exam-data (Postgres, RabbitMQ, Valkey + exporter, pg-backup job) | 12 | 1 | 2Gi | 4 | 2560Mi | 8 PVCs, 8Gi (uses 5Gi) |
| monitoring (Prometheus, Grafana, Loki, Jaeger, collector, adapter, operator, KSM, Alertmanager, 3 node-exporters, 2 Alloy) | 30 | 1 | 3Gi | 8 | 7Gi | – |

Each namespace has a **LimitRange** (default request 10m/32Mi, default limit 200m/128Mi). It fills in containers a chart
leaves unset (init containers, operator sidecars); with a quota on limits, those pods would otherwise be rejected. All
main containers have explicit requests and limits in values.

**The laptop is the real limit.** Requests are what the scheduler reserves. The Kind nodes share one 8 GB Docker VM,
and Phase 3 showed it runs out of memory before the quota does (HPA max + monitoring ≈ the whole VM).
For 500 students (proposal §5.5), measured: 300 active attempts need 3 exam-session pods (100 per pod by design),
and 300 simultaneous submissions drain from `grading.queue` with 6 auto-grading pods in about 90 s (1 s simulated
grading). A real cluster needs about 1 vCPU + 1.5 GiB per 100 concurrent students for the app tier, plus the data layer.

## Results

Filled in from the runs on 2026-11-30 (see `screenshots/p4-*`):

| Check | Result |
|---|---|
| Spread | Every critical service has one Ready pod on `exam-cluster-worker` and one on `exam-cluster-worker2`; each PDB allows exactly 1 disruption (`p4-01`). |
| Pod deletion during smoke | 8 critical pods deleted (2 rounds × gateway, auth, exam-session, answer-submission, each after the service was Ready again) while the full smoke test ran back-to-back: **4 runs × 40 steps, all passed, no failed request** (`p4-30`). |
| Rolling restart during exam | 10 students autosaving every 250 ms during `rollout restart` of answer-submission: **2 068 saves acknowledged, 0 lost, 0 failed** (`p4-31`). This test found the gateway keep-alive race: 3 × 503 were retried by the client before the fix. |
| Drain during exam | `kubectl drain exam-cluster-worker` while 10 students autosaved: 83 pods evicted and rescheduled on worker2, paced by the PDBs; evictions of `exam-pg-1` and `valkey` refused about 30 times each ("would violate the pod's disruption budget"), so the drain stopped at the data stores by design and the node was uncordoned. **3 938 saves acknowledged, 0 lost, 0 failed for good**; 2 transient 503s during the evictions were retried by the client (≤ 4.5 s). The preStop sleep then went from 5 s to 10 s, because kube-proxy on the busy node took longer than 5 s. Re-run with 10 s: **3 514 saves, 0 lost, 0 failed, 1 transient 503** retried within 3 s (`p4-32`). Draining a whole node on a CPU-saturated laptop can still produce an occasional retried request. The exam page's retry with backoff is what keeps it invisible to students. |
