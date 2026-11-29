# Architecture decisions

Short records of choices that a reader of the repo might otherwise question. Newest phase last.
Versions were checked on 2026-11-30. Pins are releases at least two weeks old at that date.

## Phase 1 — application

- **One Postgres instance, one database + user per service.** Services never read another service's database; data crosses via `/internal` HTTP or events.
- **Transactional outbox** for events caused by a request (`packages/common/src/outbox.js`): no lost events when RabbitMQ blips.
- **Deadline auto-submit lives in Answer Submission** (it owns the answers); claimed with `FOR UPDATE SKIP LOCKED`, safe with N replicas.
- **`result.compiled` event** added so one submission trace reaches Notification without waiting for the teacher to publish.
- **Account email domain** restricted by `ALLOWED_EMAIL_DOMAINS` (default `rub.edu.bt`, subdomains included).

## Phase 2 — Kubernetes, Helm, GitOps

| Area | Decision | Pin | Why |
|---|---|---|---|
| Cluster | Kind, 1 control-plane + 2 workers, cluster name `exam-cluster` | kind v0.32 (node image from that release) | Multi-node so anti-affinity/PDBs can be shown; the name avoids clashing with the Compose project `exam-platform` and other local clusters. Host ports 80/443 must be free (stop a local apache2/nginx). |
| Ingress | **ingress-nginx** (Kind provider manifest) | controller-v1.15.1 | **Upstream ingress-nginx was retired in March 2026 (repo archived, v1.15.1 is the last release, no further security fixes).** Kept because the proposal names it and it is fine for a local Kind demo; a real deployment should use a Gateway API implementation or another maintained controller. |
| GitOps | ArgoCD, installed by `cluster-up.sh` from the official manifest; everything else only via ArgoCD | v3.6.1 | Current minor line; 3.6.2/3.6.3 were < 2 weeks old. |
| Secrets | **Sealed Secrets** controller via ArgoCD (kube-system, key renewal off); only `SealedSecret` manifests are committed | chart 2.22.0 (controller 0.41.2) | Chart moved to `https://bitnami.github.io/sealed-secrets`. A new cluster normally gets a new key, which would make committed secrets undecryptable after `cluster-down`/`cluster-up`. So the key pair lives **outside Git** (`~/.config/exam-platform/`, created by `scripts/sealing-key.sh`) and `cluster-up.sh` loads it before the controller starts. The public half (`infra/sealed-secrets/pub-cert.pem`) is committed so anyone can seal. Plain values: `~/.config/exam-platform/secrets.env`. |
| Bitnami | **Not used** | – | Broadcom moved Bitnami's free versioned images to `bitnamilegacy` (no updates) in 2025; charts' future is uncertain. |
| Postgres | **CloudNativePG** operator + one `Cluster` (1 instance, PVC), agreed 2026-11-30 | chart `cnpg/cloudnative-pg` 0.29.1 (operator 1.30.1) | Maintained CNCF-sandbox operator, free images (`ghcr.io/cloudnative-pg/postgresql`), declarative roles (`managed.roles` from secrets) and `Database` CRs replace the Phase 1 init script with the same `<svc>_db` / `<svc>_user` convention. **Note:** CNPG manages Pods + PVCs directly, not a StatefulSet; the RabbitMQ operator below runs a StatefulSet. The Postgres image is the operator's default (pinned through the operator version). |
| cert-manager | Installed via ArgoCD | chart `jetstack/cert-manager` v1.21.3 | Required by the RabbitMQ Cluster Operator ≥ 2.20; also needed for TLS in Phase 4. |
| RabbitMQ | **Official RabbitMQ Cluster Operator** + one `RabbitmqCluster` (1 replica, `rabbitmq_prometheus`, image `rabbitmq:4.3.4-management` (the operator's own default — 4.1.x fails its startup probe, which calls `/api/health/checks/reached-target-cluster-size`), credentials from a SealedSecret via `secretBackend.externalSecret`) | operator v2.23.1 (release manifest vendored in Git) | Official, maintained; no upstream Helm chart, so the pinned release manifest is vendored and deployed by an ArgoCD Application. |
| Redis | **Valkey** official chart, standalone (a Deployment + PVC), ACL password auth from a SealedSecret | chart `valkey/valkey` 1.0.0 (Valkey 9.1) | Project-maintained chart; Valkey is wire-compatible with Redis, so `ioredis` and the code are unchanged. |
| Images | GHCR `ghcr.io/tsheringphuntsho18/online_examination_platform/<service>:<short-sha>` | – | GHCR requires lowercase. Repo is public; packages are made public so Kind pulls without credentials. |
| Containers | Run as UID 1000 (numeric), read-only root FS with an `emptyDir` on `/tmp`; frontend switches to `nginxinc/nginx-unprivileged` (port 8080) | – | `runAsNonRoot` needs a numeric user; stock nginx runs as root on port 80. |
| Tracing in Phase 2 | `OTEL_SDK_DISABLED=true` by default in the charts | – | No collector until Phase 3; avoids export-error noise. Flip the flag in Phase 3. |
| Resource tracking | ArgoCD `application.resourceTrackingMethod: annotation` | – | Our charts use `app.kubernetes.io/instance` in Deployment selectors; label tracking would overwrite it. |
| Sync waves | -5 project · -4 namespaces · -3 cert-manager, sealed-secrets, CNPG operator · -2 RabbitMQ operator, secrets · -1 postgres, rabbitmq, valkey · 0 services ApplicationSet · 2 frontend | – | Operators and their CRDs before the custom resources; the root app waits for each wave's Applications to be Healthy (custom health check). Applications generated by the ApplicationSet are not ordered among themselves (would need progressive syncs, which disable auto-sync); services retry dependencies instead. |
| CI | Path-filtered matrix build; one final job commits all tag bumps (`[skip ci]`, rebase-and-retry) | – | Parallel builds never race on Git; a change to `packages/common`, the lockfile, the Dockerfile template or the workflow rebuilds everything. |
| Slow networks | `scripts/kind-side-load.sh <image…>` pulls once on the host and imports into every node with `ctr` | – | On a slow link one hung pull blocks the kubelet's serialized pull queue for every pod on that node. `kind load` fails with "content digest not found" on Docker's containerd image store (multi-platform indexes), so the script exports only `linux/amd64`. |
