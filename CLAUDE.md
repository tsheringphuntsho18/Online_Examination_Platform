# CLAUDE.md — conventions for this repo

Online Examination Platform (DSO202): 15 Node.js microservices + React frontend. Phase 1 = application only
(Docker Compose). **No Helm / Kubernetes manifests / ArgoCD yet** (Phase 2, `deploy/`).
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
`grading.queue` is a fixed name (Phase 2 HPA). Document every event in `docs/events.md`.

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

## Ports & URLs (Compose)
Gateway http://localhost:8080 · Frontend http://localhost:5173 · Jaeger http://localhost:16686 ·
RabbitMQ UI http://localhost:15672 (exam / exam_pw). Inside the network: `http://<service-name>:3000`.

## Gotchas
- ESM + OpenTelemetry: `src/index.js` must import `@exam/common/tracing` **before** anything else and load the app with
  `await import()`. `http`/`https` are excluded from the ESM hook on purpose (otherwise client spans are duplicated).
- Changing queue arguments breaks redeploys (PRECONDITION_FAILED). Retry delay is per-message, so env changes are safe.
- `exam_active_sessions` is derived from Redis and is identical on every replica: aggregate with `max()`, not `sum()`.
- Deadline auto-submit is done by **answer-submission** (sweeper with `FOR UPDATE SKIP LOCKED`), not by exam-session.
- Background jobs (`ctx.every`) run on every replica, so they must claim work atomically (SKIP LOCKED, `UPDATE ... WHERE flag` returning a row, Redis NX).
- RabbitMQ per-queue Prometheus metrics are on `rabbitmq:15692/metrics/detailed?family=queue_coarse_metrics`.
- Postgres init (`scripts/db/init-databases.sh`) runs only on an empty volume. Use `make clean` after adding a database.
