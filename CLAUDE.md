# CLAUDE.md — conventions for this repo

Online Examination Platform (DSO202): 15 Node.js microservices + React frontend.
Phase 1 = application (Docker Compose). Phase 2 = Kind + Helm + ArgoCD (GitOps). Phase 3 = monitoring stack + HPAs (`docs/observability.md`). Phase 4 = HA, quotas, NetworkPolicies, TLS, PSA (`docs/high-availability.md`, `docs/security.md`).
Decisions and pinned versions: `docs/decisions.md`.
Design docs: `docs/api.md` (endpoints), `docs/data-model.md` (tables), `docs/events.md` (RabbitMQ events).

## Working rules
- Do **not** run `git add` / `git commit` / `git init`. The team commits themselves.
- After a change: `docker compose up -d --build <svc>` then `make smoke`. Fix failures before moving on.
- Keep `docs/api.md`, `docs/events.md`, `docs/data-model.md`, README and this file in sync with code.

## Stack
Node 20 (containers) · Express 5 · ES modules · npm workspaces · zod 4 · pino · prom-client ·
OpenTelemetry SDK (OTLP/proto → Jaeger) · pg · ioredis · amqplib · PostgreSQL 16 · Redis 7 · RabbitMQ 3.

## Service shape (every service is identical in structure)
```
services/<name>/
  package.json        deps: "@exam/common": "*", express, + service-specific
  Dockerfile          GENERATED from scripts/service.Dockerfile.template (make dockerfiles), never hand-edit
  src/index.js        3 lines: import '@exam/common/tracing' first, then dynamic import of common + app
  src/app.js          default export = service definition for runService()
  src/routes/         public router (mounted at /api/<short>) and internal router (mounted at /internal)
  src/db/migrations/  NNN_name.sql, applied once in order (schema_migrations table, advisory lock)
  src/consumers/      RabbitMQ handlers (if any)
  src/lib/            business logic helpers (optional)
```

`src/app.js` contract (see `packages/common/src/service.js`):
```js
export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) }, // optional
  redis: true,  amqp: true,                                               // optional
  config: { MY_VAR: z.string().url() },  // extra env vars (zod shape), validated at boot
  setup(ctx) {  // ctx = { config, logger, metrics, health, http, db, redis, amqp, audit, app, every, isStopped }
    ctx.app.use('/api/things', thingRoutes(ctx));
    ctx.app.use('/internal', internalRoutes(ctx));
    ctx.amqp.consume('things.events', handler);   // queue + bindings from common/src/topology.js; idempotent handlers!
    ctx.every('sweeper', 5000, async () => { ... });                 // runs on every replica → claim work atomically
  },
};
```

## Rules every service follows
- Listens on **3000** in the container. Only gateway (8080) and frontend (5173) are published.
- Public routes `/api/<short>/...` (reached via gateway). Service-to-service routes under `/internal/...`;
  the gateway refuses any path containing `/internal`.
- Identity comes from gateway headers `X-User-Id` / `X-User-Role` → `req.user`. Use `requireAuth`,
  `requireRole('teacher')` (admin passes every role check), `assertOwner(req, ownerId)`.
- Validate every input with `validate({ body, query, params })` (zod) → `req.valid.*`.
- Throw `AppError` helpers (`notFound`, `conflict`, `forbidden`, `badRequest`...). The shared handler renders
  `{ "error": { "code", "message", "details" } }`. Express 5 catches async errors; no try/catch is needed for that.
- Stateless: no in-memory state across requests. Live exam state is in Redis; anything else is in the service's own DB.
- Own database only (`<svc>_db`). Other services' data comes via `ctx.http.to(URL).get('/internal/...')`
  (timeout, retries for idempotent calls, trace + request-id propagation) or from event payloads.
- Never hard-code hosts: upstream URLs are env vars (`USER_SERVICE_URL`, ...).
- Must start when dependencies are down (retry with backoff; `/readyz` = 503 until ready).
- IDs are UUIDs, timestamps are UTC ISO-8601 (pg timestamptz is returned as an ISO string), times enforced server-side.
- Audit important actions: `ctx.audit(action, entity, entityId, metadata)` (fire-and-forget, routing key `audit.<svc>`).
- Metrics: shared HTTP metrics are automatic. Add business metrics with `ctx.metrics.counter/gauge/histogram`
  (snake_case, `_total` suffix for counters). A `service` label is added automatically.
- Manual spans for key operations: `withSpan('grading.grade', attrs, async (span) => ...)`.
- Logging: `ctx.logger.info({ key: value }, 'message')`. trace_id/span_id/request_id are added automatically.
  Never log passwords or tokens (except the documented password-reset token).

## Messaging
Exchange `exam.events` (topic, durable). `ctx.amqp.publish(routingKey, data)` wraps data in
`{eventId, type, occurredAt, source, data}` and waits for the publisher confirm. Consumers: `ctx.amqp.consume(queue, handler)`.
**All queues and bindings are defined once in `packages/common/src/topology.js`**, and every service declares the whole topology on
connect, so nothing is dropped if a publisher starts before a consumer. Add new queues there.

**Publishing after a DB change → use the transactional outbox** (`outbox: true` in app.js):
`await db.tx(async (c) => { ...state change...; await ctx.outbox.add(c, 'thing.happened', data, { eventId }); }); ctx.outbox.kick();`
The event is committed with the state, and the relay (every replica, `SKIP LOCKED`, 1 s) publishes it with the original trace context.
Never "update DB, then amqp.publish and hope": a broker blip loses that event. Inside a **consumer**, `ctx.amqp.publish` is fine
(a failure throws → the message is retried). Answer Submission has its own equivalent (`event_published_at` + outbox sweeper).
The helper declares `<queue>`, `<queue>.retry` and `<queue>.dlq`, uses manual ack, retries `AMQP_MAX_RETRIES` times, then dead-letters.
Trace context travels in message headers. Handlers **must be idempotent** (use unique keys / upserts).
`grading.queue` is a fixed name (Phase 3 HPA). Document every event in `docs/events.md`.

## Adding a new service
1. `mkdir -p services/<name>/src/{routes,db/migrations,consumers}`; copy `package.json` + `src/index.js` from `services/user-service`.
2. Write `src/app.js`, routes and migrations. Add the DB name to `SERVICE_DATABASES` in docker-compose (requires `make clean` to re-init Postgres).
3. `make dockerfiles` to generate its Dockerfile. `npm install` at the root to update the lockfile.
4. Add a compose block (`<<: *service`, env with `SERVICE_NAME`, `DATABASE_URL`, upstream URLs).
5. If it is public, add its prefix to `services/api-gateway/src/routes/table.js` and its URL to the gateway env.
6. Update docs + `scripts/smoke.mjs`.

## Scripts
- `make seed` (`scripts/seed.mjs`): idempotent demo data (admin, 2 teachers, 10 students, DSO202 course, 10 questions, exam, open window).
- `make smoke` (`scripts/smoke.mjs`): full §8 flow through the gateway with its own throwaway users (≈ 40 steps, about 2 min including a real deadline).
- `make resilience` (`scripts/resilience.mjs`): SIGKILLs exam-session + answer-submission mid-exam, then checks resume. Needs seed.
- `scripts/lib/api.mjs`: shared gateway client, step runner, `poll()`.

## Frontend
`frontend/`: React 19 + Vite 7 + React Router, plain CSS design system, `lucide-react` icons, Inter (bundled via `@fontsource-variable`).
API calls go **only** to `/api/*` (same origin). nginx proxies them to `API_GATEWAY_URL`; `npm run dev -w frontend` proxies to
`GATEWAY_URL` (default http://localhost:8080). Its Dockerfile is hand-written (not generated).

Structure and UI conventions:
- `src/styles.css`: **all** styling. Design tokens on `:root` (light) with a dark palette under `prefers-color-scheme` and
  `[data-theme=dark]` (user menu → Theme). Use tokens (`var(--surface)`, `--text-2`, `--primary`...), never raw colors in JSX.
- `src/components/ui.jsx`: primitives: `Button` (variants primary/soft/ghost/danger, `loading`, `icon`), `Card`, `PageHeader`
  (title, crumbs, actions), `Stat`, `Badge`/`StatusBadge`/`TypeBadge`, `Tabs`, `Segmented`, `Switch`, `Field`, `SearchInput`,
  `EmptyState`, `Skeleton*`, `ErrorBox`, `ScoreRing`, `Progress`, `Avatar`, hooks `useLoad`/`useAction`/`useNow`, formatters (`lib/format.js`).
- `src/components/feedback.jsx`: `Modal`, `useToast()` (success/error/warning/info), `useConfirm()` (awaitable; never `window.confirm`).
  Destructive actions always confirm; successful mutations toast.
- `src/components/charts.jsx`: `ColumnChart` and `BarList`. Single series, one hue (`--chart-1`, validated for both themes), hover
  tooltip and a Table toggle for accessibility.
- `src/components/Shell.jsx`: sidebar (role-based nav, grading count), notification bell (polls every 30 s), user/theme menu.
- Every page: `PageHeader` → content in `Card`s; `Loading` handles skeleton/error/retry; lists have an `EmptyState` with a next action.
- Pages: `src/pages/{student,teacher,admin}`. Teacher home is a dashboard (`/teacher`); exams are built with a 3-step builder (`/teacher/exams/new`).
- Exam page (`ExamPage.jsx`): briefing before the clock starts (skipped on resume), timer from the server clock (warnings at 5 and 1 min),
  autosave (800 ms debounce + 10 s flush + flush on unload, offline-aware), palette with flag-for-review (flags kept in localStorage per
  attempt), keyboard shortcuts (A–D/1–4, T/F, ←/→, M), submit-review modal, proctoring events.

## Kubernetes / GitOps (Phase 2)
**Git is the only way to deploy.** ArgoCD syncs `main` (auto-sync, prune, self-heal); `kubectl apply`/`helm install` of app resources
is reverted. Workflow: `make cluster-up` → `kubectl apply -f argocd/root-app.yaml` (the only manual step) → push to `main`.

```
infra/kind/cluster.yaml     Kind: 1 control-plane (ingress-ready, 80/443) + 2 workers, cluster "exam-cluster"
infra/ingress-nginx/        vendored ingress-nginx v1.15.1 (upstream retired — docs/decisions.md)
infra/rabbitmq-operator/    vendored RabbitMQ Cluster Operator v2.23.1
infra/namespaces/           exam-app, exam-data, monitoring
charts/exam-lib/            library chart: ALL Kubernetes templates (Deployment, Service, ConfigMap, SA, Ingress, HPA/ServiceMonitor/PDB flags)
charts/services/<svc>/      values.yaml only (image, replicas, port, env, resources, flags) + one include line
charts/frontend/            same, nginx-unprivileged on 8080, ingress "/"
charts/exam-platform/       umbrella (helm install without ArgoCD) — regenerate with scripts/gen-umbrella.sh
charts/data/                CNPG Cluster + Databases (postgres/), RabbitmqCluster (rabbitmq/), Valkey values
argocd/root-app.yaml        app-of-apps; argocd/projects, argocd/infra (waves -5..-1), appset-services.yaml (wave 0/1), frontend.yaml (wave 2)
argocd/secrets/             SealedSecrets ONLY (generated by scripts/seal-secrets.sh)
.github/workflows/build.yml changed services → ghcr.io/<owner>/<repo>/<svc>:<short-sha> → "[skip ci]" commit bumping image.tag
```

Rules:
- Never hand-edit `image.tag` in `charts/**/values.yaml` (CI owns it). Never commit plain Secrets.
- Common env (all service URLs, logging, `OTEL_EXPORTER_OTLP_ENDPOINT` → otel-collector) is generated by `exam-lib`; per-service `env` only for specifics.
- Secret env (`DATABASE_URL`, `AMQP_URL`, `REDIS_URL`, `JWT_SECRET`, …) comes from `<svc>-secret` (SealedSecret) via `envFrom`.
  Change a secret: edit `~/.config/exam-platform/secrets.env` → `make seal-secrets` → commit `argocd/secrets/` → bump `secretRevision` in the chart.
- The Sealed Secrets key pair lives in `~/.config/exam-platform/` (outside Git) and is loaded by `cluster-up.sh`; without it, committed
  secrets can't be decrypted. Share it privately; `infra/sealed-secrets/pub-cert.pem` is the public half.
- New service on Kubernetes: `scripts/gen-chart.sh <svc>` (+ env/flags), add its DB to `charts/data/postgres/values.yaml` and
  `scripts/seal-secrets.sh`, `make seal-secrets`, `scripts/gen-umbrella.sh`, commit. The ApplicationSet picks the chart up automatically.
- Self-heal reverts fields the charts declare (replicas, image, resources, probes…); fields the charts never set are invisible to ArgoCD's diff.
- Slow/flaky network: `scripts/kind-side-load.sh <image…>` (host pull + import into every node). `make kind-load` builds images locally.
- StatefulSet pods that never became Ready are not replaced by a rolling update — delete the pod once after fixing the spec.
- `argocd/root-app.yaml` is not managed by itself: after changing it (e.g. its `include` pattern), run `kubectl apply -f argocd/root-app.yaml` again.

## Observability (Phase 3)
```
argocd/monitoring/          kube-prometheus-stack (wave -2: CRDs), prometheus-adapter, loki, alloy, otel-collector, jaeger, exam-monitoring (wave 3)
charts/monitoring/*.yaml    values for those community charts (pinned versions are in the Applications)
charts/monitoring/exam-monitoring/  local chart: RabbitMQ ServiceMonitor, CNPG PodMonitor, PrometheusRule exam-platform, dashboards/*.json
scripts/gen-dashboards.py   generates the dashboard JSON (make dashboards) — edit there, commit both
scripts/load.mjs            HPA load (attempts = STUDENTS × WINDOWS; SAVES_PER_SEC, SUBMIT) — make load-k8s
```
- New business metric → it is scraped automatically (ServiceMonitor from exam-lib). Add it to `docs/observability.md` and, if useful, a panel.
- New alert → `prometheusrule.yaml` (label `team: exam-platform`, threshold in that chart's values). Alertmanager routes to `null`.
- HPA: `hpa.enabled/minReplicas/maxReplicas/metrics` in the service values; behaviour defaults live in `exam-lib`. A new custom
  metric also needs a rule in `charts/monitoring/prometheus-adapter-values.yaml`. Never put `replicas` back while an HPA is on.
- Gauges that every replica reports identically (`exam_active_sessions`) must be divided by the pod count in the adapter rule.
- Loki labels stay low-cardinality (`namespace`, `app`, `container`, `level`); never make `trace_id`/ids labels.
- UIs: `make grafana|prometheus|alertmanager|jaeger` (port-forwards). Grafana admin password: secret `monitoring/grafana-admin`.

## HA and security (Phase 4)
- Critical services (gateway, auth, exam-session, answer-submission): ≥ 2 replicas, `pdb.enabled`, `topologySpread: true`.
  HPAs: exam-session, answer-submission, auto-grading (custom/external metrics) and api-gateway (CPU, Phase 5; the
  resource metrics API is served by Prometheus Adapter). Phase 5 tuning values and why: `docs/tuning-log.md`.
  New critical service → same three flags. Everything else: 1 replica (laptop memory), documented in values.
- **New service-to-service call → add the caller to `internalCallers` in `charts/platform-policies/values.yaml`**
  (default-deny ingress, otherwise the call times out). New store client → the store's `clients` list. Then `make netpol-test`.
- Turning an HPA on/off → also update the list in `templatePatch` of `argocd/appset-services.yaml` (ArgoCD ignores
  `spec.replicas` only for HPA services; elsewhere `replicaCount` must stay authoritative).
- Quotas (`infra/namespaces/quotas.yaml`) are sized for HPA max + surge: raising an HPA max means recalculating them.
- Every container needs requests and limits (quota on limits; the LimitRange fills only what charts leave unset).
- exam-app/exam-data enforce Pod Security `restricted`: numeric non-root user, seccomp RuntimeDefault, drop ALL, no privilege escalation.
- Ingress TLS: `ingress.tls.secretName: exam-local-tls` (cert-manager, `infra/tls/`). Scripts use https + `scripts/lib/k8s-env.sh`.

## Load tests and capacity (Phase 5)
```
scripts/seed-load.js        500 load students (load.s001…500@rub.edu.bt), course LOAD500, 20-question exam; new window per run
load-tests/exam-journey.js  k6 student journey (login → start → autosave ~10 s → proctoring → submit → poll); thresholds
load-tests/k6-job.yaml      k6 as a Job in namespace load-test (hostAliases exam.local → ingress ClusterIP), remote write → Prometheus
scripts/k6-run.sh <vus>     seed → Job → results in load-tests/results/<testid>/ → lost-submission check in Postgres → capacity.md
scripts/chaos.sh            random pod deletions (exam-session, answer-submission, auto-grading) + one Valkey restart
scripts/capacity-report.py  Prometheus figures for one run (HPA replicas/timing, CPU/mem/p95/errors per service, nodes)
```
- `make load-100|load-250|load-350|load-500|load-500-chaos`. Results are evidence: commit them; change settings only with a
  tuning-log entry (before/after/evidence/effect) in `docs/tuning-log.md`.
- The laptop (one 12-vCPU VM shared by 3 Kind nodes) is the limit, not a single service: see `docs/capacity-plan.md`.
- Node in a non-interactive shell may be v12: the *-k8s scripts switch to nvm's newest Node (`scripts/lib/k8s-env.sh`).

## Ports & URLs (Compose)
Compose: Gateway http://localhost:8080 · Frontend http://localhost:5173 · Jaeger http://localhost:16686 ·
RabbitMQ UI http://localhost:15672 (exam / exam_pw). Inside the network: `http://<service-name>:3000`.
Kind: app https://exam.local (`127.0.0.1 exam.local` in /etc/hosts) · ArgoCD `kubectl -n argocd port-forward svc/argocd-server 8443:443`.
Compose and Kind both want lots of memory: run one at a time on a 4 GB Docker VM.

## Gotchas
- ESM + OpenTelemetry: `src/index.js` must import `@exam/common/tracing` **before** anything else and load the app with
  `await import()`. `http`/`https` are excluded from the ESM hook on purpose (otherwise client spans are duplicated).
- Changing queue arguments breaks redeploys (PRECONDITION_FAILED). Retry delay is per-message, so env changes are safe.
- `exam_active_sessions` is derived from Redis and is identical on every replica: aggregate with `max()`, not `sum()`.
- Deadline auto-submit is done by **answer-submission** (sweeper with `FOR UPDATE SKIP LOCKED`), not by exam-session.
- Background jobs (`ctx.every`) run on every replica, so they must claim work atomically (SKIP LOCKED, `UPDATE ... WHERE flag` returning a row, Redis NX).
- RabbitMQ per-queue Prometheus metrics are on `rabbitmq:15692/metrics/detailed?family=queue_coarse_metrics`.
- Postgres init (`scripts/db/init-databases.sh`) runs only on an empty volume. Use `make clean` after adding a database.
