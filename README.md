# Online Examination Platform

DSO202 final project (College of Science and Technology): a 15-microservice online exam platform built to be
orchestrated on Kubernetes (Helm + ArgoCD), observed with Prometheus / OpenTelemetry / Loki / Grafana, and autoscaled on
custom metrics.

- **Phase 1:** the complete application, running locally with Docker Compose.
- **Phase 2:** a 3-node Kind cluster, Helm charts (library + per-service + umbrella), deployed **only** by ArgoCD from this repo; CI builds changed services to GHCR and commits the new tag.
- **Phase 3:** observability on the cluster (Prometheus, Alertmanager, Grafana, Loki + Alloy, OpenTelemetry Collector + Jaeger) and HPAs on custom metrics (Prometheus Adapter), all installed by ArgoCD. See [docs/observability.md](docs/observability.md).
- **Phase 4:** high availability (2+ replicas spread over both workers, PDBs, zero-downtime rollouts), quotas and limits, NetworkPolicies, TLS (`https://exam.local`), Pod Security, least-privilege RBAC. See [docs/high-availability.md](docs/high-availability.md) and [docs/security.md](docs/security.md).
- **Phase 5:** load tests with k6 in the cluster (100–500 students), tuning from the results, capacity plan and the final demo. See [docs/capacity-plan.md](docs/capacity-plan.md), [docs/tuning-log.md](docs/tuning-log.md), [docs/demo.md](docs/demo.md).

## From zero to demo (Kubernetes)

On a fresh machine. About 30–45 minutes, mostly image downloads. Then follow [docs/demo.md](docs/demo.md).

**Prerequisites**

- Linux or macOS with Docker (Docker Desktop: **8 GB RAM**, all CPUs; nothing else heavy running).
- `kind` (≥ 0.24, so NetworkPolicy is enforced), `kubectl`, `helm`, `kubeseal`, `jq`, `envsubst`, Node ≥ 20, Python 3.
- Free host ports 80/443.
- The Sealed Secrets key pair in `~/.config/exam-platform/`. Ask a teammate; it is never in Git. Without it, run
  `scripts/sealing-key.sh` + `make seal-secrets` and push the new `argocd/secrets/`.
- Once: `echo "127.0.0.1 exam.local" | sudo tee -a /etc/hosts`

**1. Cluster and GitOps (≈ 20 min)**

```bash
git clone https://github.com/tsheringphuntsho18/Online_Examination_Platform.git && cd Online_Examination_Platform
make cluster-up                          # Kind (1 control-plane + 2 workers), ingress-nginx, ArgoCD, sealing key
kubectl apply -f argocd/root-app.yaml    # the only manual step: ArgoCD installs everything else from Git
kubectl -n argocd get applications -w    # wait until all ≈ 35 are Synced / Healthy
```

Slow network: pre-load the big images with `scripts/kind-side-load.sh <image…>` (see Troubleshooting below).

**2. Access and data (≈ 5 min)**

```bash
make trust-ca            # trust the cluster's local CA → https://exam.local without a warning
make seed-k8s            # demo users + DSO202 course + quiz with an open window (logins printed)
make seed-load           # 500 load-test students + LOAD500 course + 20-question exam
make smoke-k8s           # 40-step end-to-end check (also traces + logs)
```

**3. Verify each phase**

```bash
make ha-test T=spread && make netpol-test        # HA spread, NetworkPolicies (Phase 4)
make grafana                                     # dashboards "Exam Platform – Application / Infrastructure" (Phase 3)
make load-100                                    # k6 in the cluster, results in load-tests/results/ (Phase 5)
```

**4. Demo:** the pre-demo checklist and the 6 steps are in [docs/demo.md](docs/demo.md).

**Tear down:** `make cluster-down` (data is lost; the sealing key stays in `~/.config/exam-platform/`).

## Quick start (Docker Compose, Phase 1)

Requirements: Docker with Compose v2 (give the Docker VM **≥ 4 GB RAM**; the stack uses about 1 GB), and Node ≥ 20 on the host for the scripts.

```bash
make up          # creates .env, builds and starts everything (≈ 20 containers), waits until every service is READY
make seed        # demo data; prints the logins
make smoke       # full end-to-end exam flow through the gateway (exits non-zero on failure, ~2 min)
make resilience  # kills exam-session + answer-submission mid-exam and checks nothing is lost
make logs SERVICE=auth-service
make down        # or `make clean` to also delete all data
```

| URL | What |
|---|---|
| http://localhost:5173 | **Frontend** |
| http://localhost:8080 | API Gateway (all API calls) |
| http://localhost:16686 | Jaeger UI (traces) |
| http://localhost:15672 | RabbitMQ management (`exam` / `exam_pw`) |

Demo logins after `make seed`:

| Role | Email | Password |
|---|---|---|
| admin | admin@rub.edu.bt | `Admin#12345` |
| teacher | teacher1@rub.edu.bt, teacher2@rub.edu.bt | `Teacher#123` |
| student | student01@rub.edu.bt … student10@rub.edu.bt | `Student#123` |

## The UI

A modern, accessible single-page app with light and dark themes (follows the OS by default; switch in the user menu), responsive down to phones.
The login page has one-click **demo account** buttons. Highlights:

- **Students:** a dashboard showing live exam windows with countdowns, upcoming exams, results and notifications. A briefing screen
  comes before the clock starts. The exam screen has a server-synced timer (warnings at 5 and 1 minutes), a question palette with
  flag-for-review, keyboard shortcuts, autosave status, an offline banner and a submit-review modal. The result page shows a score ring
  and a per-question breakdown with teacher feedback.
- **Teachers:** a dashboard of what needs attention (answers to grade, proctoring alerts, drafts) and live windows. Courses come with
  enrolment search. The question bank has filters and an editor modal. A 3-step exam builder (details → questions → review) lets you
  reorder questions and override marks. The exam page has tabs: overview with a score-distribution chart and question difficulty,
  windows with scheduling presets, results with publishing, proctoring timelines and questions. The grading queue has a focus mode
  (Save & next, quick scores, Ctrl+Enter).
- **Admins:** user management (role changes, enable/disable, account creation), analytics with drill-down, and an audit log with
  expandable details and links to Jaeger traces.

## Demo flow (§8)

1. **Teacher** (teacher1): *Courses* → DSO202 → enrol students. *Question bank* → add MCQ / true-false / short answer.
   *Exams* → create (pick questions, duration, pass mark) → *Publish* → schedule a window.
2. **Student**: the dashboard lists open exams → *Start exam*. The page shows a server-synced countdown, question navigation and an
   autosave indicator (it saves 800 ms after each change and flushes every 10 s). Switching tabs, copying or pasting is reported to proctoring.
   Refreshing the browser (or restarting the exam-session / answer-submission containers) resumes the same attempt with all saved answers.
3. **Submit**, or let the timer run out: the server auto-submits the saved answers and rejects late saves.
4. Auto-grading scores MCQ / true-false at once; short answers land in the teacher's **Grading queue**.
5. Teacher grades → result compiled → *Exams → (exam) → Publish graded results* → the student gets a notification and sees the score and feedback.
6. **Admin**: *Users* (roles, enable/disable, create accounts), *Analytics* (avg/min/max, pass rate, question difficulty), *Audit log*
   (every action from every service, with a link to its Jaeger trace).

## Services

All services listen on port 3000 in their container and expose `GET /healthz`, `GET /readyz`, `GET /metrics`.

| # | Service | Gateway prefix | Store | Notable |
|---|---|---|---|---|
| 1 | api-gateway | entry point | – | JWT check, rate limits, never routes `/internal` |
| 2 | auth-service | `/api/auth` | Postgres `auth_db`, Redis db0 | JWT access + rotating refresh tokens, reset token logged |
| 3 | user-service | `/api/users` | Postgres `user_db` | profiles and roles |
| 4 | course-service | `/api/courses` | Postgres `course_db` | courses, modules, enrolment |
| 5 | question-bank-service | `/api/questions` | Postgres `question_db` | MCQ / TF / short answer, answers never leave via the paper |
| 6 | exam-management-service | `/api/exams` | Postgres `exam_db` | draft → published (locked), paper / answer-key |
| 7 | scheduling-service | `/api/schedules` | Postgres `scheduling_db` | windows, live eligibility, `exam.scheduled` |
| 8 | exam-session-service | `/api/sessions` | Redis db1 | attempts, server deadline, `exam_active_sessions` |
| 9 | answer-submission-service | `/api/submissions` | Postgres `submission_db` | autosave, submit, deadline sweeper, outbox |
| 10 | auto-grading-service | `/api/grading` | Postgres `grading_db` | consumes **`grading.queue`** |
| 11 | manual-grading-service | `/api/manual-grading` | Postgres `manual_grading_db` | teacher queue |
| 12 | result-service | `/api/results` | Postgres `result_db` | compile, publish |
| 13 | proctoring-service | `/api/proctoring` | Postgres `proctoring_db` | browser events, flag threshold |
| 14 | notification-service | `/api/notifications` | Postgres `notification_db` | in-app list, simulated email (log line) |
| 15 | analytics-audit-service | `/api/analytics` | Postgres `analytics_db` | audit log, exam statistics |
| – | frontend | `/` | – | React + Vite, served by nginx, `/api` → gateway |

Docs: [API reference](docs/api.md) · [Data model](docs/data-model.md) · [Event catalogue](docs/events.md) · [Proposal](docs/proposal.pdf) ·
conventions for contributors: [CLAUDE.md](CLAUDE.md)

## Repository layout

```
packages/common/   shared runtime: config, tracing, logger, metrics, health, shutdown, pg/redis/amqp (+ topology), auth, http client, errors, audit
services/<svc>/    one folder per microservice, identical structure (see CLAUDE.md)
frontend/          React + Vite (nginx)
scripts/           seed, smoke, resilience, Postgres init, Dockerfile template
docs/              proposal, API, data model, events, decisions, observability
charts/            Helm: exam-lib (library), services/<svc>, frontend, exam-platform (umbrella), data/, monitoring/ (values + exam-monitoring chart)
argocd/            GitOps: root-app (app-of-apps), project, infra + monitoring Applications, services ApplicationSet, SealedSecrets
infra/             Kind cluster config, vendored ingress-nginx + RabbitMQ operator, namespaces
.github/workflows/ CI: build changed services → GHCR → tag bump commit
```

## Observability (built into every service)

- **Logs:** JSON (pino) on stdout. Every line has `service`, `trace_id`, `span_id`, `request_id` (plus `user_id` when known).
  Startup lines have `trace_id: null`. The frontend's nginx also logs JSON.
- **Traces:** OpenTelemetry auto-instrumentation (http, express, pg, ioredis, fetch) plus manual spans (`auth.login`, `session.start`,
  `submission.finalize`, `grading.grade`, `result.compile`, ...), sent over OTLP to Jaeger. W3C trace context crosses HTTP **and RabbitMQ**,
  so one exam submission is one trace: gateway → answer-submission → RabbitMQ → auto-grading → result / manual-grading → notification, analytics.
  *Find it:* Jaeger → service `api-gateway` → operation `POST /api/submissions/:id/submit`.
- **Metrics:** default Node metrics, `http_request_duration_seconds` / `http_requests_total` `{service,method,route,status_code}`, and:

| Service | Business metrics |
|---|---|
| exam-session | `exam_active_sessions` (gauge from Redis; same on every replica → use `max()`), `exam_sessions_started_total`, `exam_sessions_resumed_total`, `exam_session_start_rejected_total{reason}` |
| answer-submission | `answer_saves_total{type="autosave\|final"}`, `answer_save_duration_seconds{type}`, `answer_saves_rejected_total{reason}`, `submissions_finalized_total{reason}` |
| auto-grading | `grading_duration_seconds`, `submissions_graded_total{result="ok\|error"}`, `manual_grading_items_routed_total` |
| RabbitMQ | `rabbitmq_detailed_queue_messages_ready{queue="grading.queue"}` on `:15692/metrics/detailed?family=queue_coarse_metrics` |
| others | `logins_total{result}`, `registrations_total{role}`, `courses_created_total`, `enrolments_total`, `questions_created_total{type}`, `exams_published_total`, `schedules_created_total`, `eligibility_checks_total{result}`, `manual_grades_total`, `manual_grading_pending_items`, `results_compiled_total`, `results_published_total`, `proctoring_events_total{type}`, `proctoring_flags_total`, `notifications_created_total{type}`, `emails_sent_total`, `audit_events_total`, `gateway_upstream_errors_total`, `gateway_rate_limited_total`, `amqp_messages_published_total`, `amqp_messages_consumed_total{queue,outcome}` |

- **Health:** `/healthz` = process alive. `/readyz` = own Postgres/Redis/RabbitMQ usable (503 otherwise, and while shutting down).
- **Shutdown:** SIGTERM → not ready → stop accepting → drain in-flight requests, messages and jobs → close AMQP/DB/Redis → flush traces → exit (≤ 10 s).

## Kubernetes (Phase 2)

Everything is deployed by **ArgoCD from `main`** — no `helm install`, no `kubectl apply` of app resources. Decisions and pinned versions: [docs/decisions.md](docs/decisions.md).

### From nothing

Prerequisites: Docker (give the VM ≥ 6 GB if you can; stop the Compose stack first), `kind`, `kubectl`, `helm`, `kubeseal`, free host ports 80/443
(e.g. `sudo systemctl stop apache2`), the Sealed Secrets key pair in `~/.config/exam-platform/` (ask a teammate; never in Git), and once:

```bash
echo "127.0.0.1 exam.local" | sudo tee -a /etc/hosts
```

```bash
make cluster-up                        # Kind (1 control-plane + 2 workers), ingress-nginx, ArgoCD; prints the ArgoCD password
kubectl apply -f argocd/root-app.yaml  # the ONLY manual step — ArgoCD installs everything else from Git in sync-wave order
make seed-k8s                          # demo data through http://exam.local (same logins as Compose)
make smoke-k8s                         # Phase 1 end-to-end smoke test through http://exam.local
```

| URL | What |
|---|---|
| https://exam.local | Frontend (`/`) and API (`/api` → api-gateway) through ingress-nginx, TLS from cert-manager (Phase 4; `make trust-ca` once) |
| https://localhost:8443 | ArgoCD (`kubectl -n argocd port-forward svc/argocd-server 8443:443`, user `admin`) |

Sync waves: project (-5) → namespaces (-4) → cert-manager, sealed-secrets, CloudNativePG operator (-3) → RabbitMQ operator, SealedSecrets (-2)
→ Postgres (CNPG, 1 DB + role per service), RabbitMQ, Valkey (-1) → services ApplicationSet (0) → frontend (2).

### Deploying a change (GitOps demo)

Change code in `services/<svc>/` and push to `main` → GitHub Actions builds only that service, pushes
`ghcr.io/tsheringphuntsho18/online_examination_platform/<svc>:<short-sha>` and commits the new `image.tag` (`[skip ci]`) →
ArgoCD (polls every 60 s) rolls out only that Deployment. A change to `packages/common` rebuilds every service.

Self-heal: `kubectl -n exam-app scale deploy/auth-service --replicas=3` is reverted to the value in Git within seconds.
Persistence: `kubectl -n exam-data delete pod exam-pg-1` → CloudNativePG recreates it on the same PVC; data is intact.

### Secrets

`argocd/secrets/` holds **SealedSecrets only**. Plain values live in `~/.config/exam-platform/secrets.env` (generated once).
`make seal-secrets` re-encrypts them with `infra/sealed-secrets/pub-cert.pem`; commit the result. The private key never leaves
`~/.config/exam-platform/` and is loaded into every new cluster by `cluster-up.sh`, so a rebuilt cluster can decrypt the committed secrets.

### Troubleshooting

- **Pods stuck in `ContainerCreating` / `Pulling` for minutes** (slow network): `scripts/kind-side-load.sh <image…>` pulls once on the host
  and imports into every node; then delete the stuck pod.
- **A new folder under `argocd/` is ignored:** the root app does not manage its own manifest, so re-run `kubectl apply -f argocd/root-app.yaml` after changing it.
- **Offline development:** `make kind-load` builds images locally and loads them with the tag the charts currently use.
- **Memory:** the application alone needs ~3.5 GB of the Docker VM, and with the Phase 3 monitoring stack about 6 GB. Give the Docker VM 7 GB on a 16 GB laptop: the VM's memory comes out of the host's, and a bigger VM makes the host swap, which stalls the whole cluster (probes time out, Postgres restarts). Don't run Compose and Kind at the same time.

## Observability and autoscaling on Kubernetes (Phase 3)

ArgoCD installs the stack from `argocd/monitoring/` into the `monitoring` namespace. Full guide (UIs, metric names, alerts, traces, logs):
[docs/observability.md](docs/observability.md).

| UI | Command | URL |
|---|---|---|
| Grafana (dashboards **Exam Platform – Application / Infrastructure**) | `make grafana` | http://localhost:3000 (user `admin`) |
| Prometheus | `make prometheus` | http://localhost:9090 |
| Alertmanager | `make alertmanager` | http://localhost:9093 |
| Jaeger | `make jaeger` | http://localhost:16686 |

```bash
kubectl get hpa -n exam-app     # exam-session 2–10 @ 100 active attempts, answer-submission 2–8 @ 50 saves/s, auto-grading 1–6 @ 20 queued
make load-k8s                   # 300 real exam attempts → exam-session scales up, and back down ~2 min after they expire
```

## High availability and security on Kubernetes (Phase 4)

```bash
make trust-ca                 # trust the cluster's local CA once, then open https://exam.local
make ha-test T=spread         # critical replicas: one per worker; PDBs
make ha-test T=pod-kill       # delete critical pods during smoke-k8s → 40/40
make ha-test T=rollout        # restart answer-submission while students autosave → no answer lost
make ha-test T=drain          # drain a worker during an exam → paced/stopped by PDBs, exam keeps working
make netpol-test              # NetworkPolicies: blocked and allowed calls
```

## Kubernetes readiness

- Stateless replicas: live attempts are in Redis; background jobs claim work atomically (`FOR UPDATE SKIP LOCKED`, Redis `NX`); migrations take an advisory lock.
- Services start in any order and retry their dependencies; the RabbitMQ topology is declared by every service.
- Autoscaling inputs: `exam_active_sessions` (Exam Session), `rate(answer_saves_total[1m])` (Answer Submission), `grading.queue` depth (Auto-Grading).
  Set `GRADING_SIMULATED_DELAY_MS` to make a grading backlog visible in k6 tests, and `RATE_LIMIT_ENABLED=false` (or raise the limits) for load tests.
- Set `SHUTDOWN_DELAY_MS≈5000` behind a Kubernetes Service so endpoints drain before the server stops accepting connections.

## Configuration

Everything is configured with environment variables (see [.env.example](.env.example)). Shared variables:

| Variable | Default | Purpose |
|---|---|---|
| `SERVICE_NAME` | set in image | service and trace resource name |
| `PORT` | 3000 | listen port |
| `LOG_LEVEL` | info | pino level |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | – | OTLP/HTTP base URL (Jaeger `http://jaeger:4318`) |
| `OTEL_SDK_DISABLED` | false | turn tracing off |
| `DATABASE_URL` / `PG_POOL_MAX` | – / 5 | the service's own Postgres DB |
| `REDIS_URL` | – | Redis (logical DB per service) |
| `AMQP_URL`, `AMQP_EXCHANGE`, `AMQP_PREFETCH`, `AMQP_MAX_RETRIES`, `AMQP_RETRY_DELAY_MS` | – / exam.events / 10 / 3 / 5000 | RabbitMQ |
| `HTTP_CLIENT_TIMEOUT_MS`, `HTTP_CLIENT_RETRIES` | 5000 / 2 | service-to-service calls |
| `SHUTDOWN_TIMEOUT_MS`, `SHUTDOWN_DELAY_MS` | 10000 / 0 | graceful shutdown |
| `*_SERVICE_URL` | – | upstream base URLs, e.g. `USER_SERVICE_URL=http://user-service:3000` |

Service-specific: gateway `JWT_SECRET`, `RATE_LIMIT_ENABLED`, `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`, `UPSTREAM_TIMEOUT_MS`, `CORS_ORIGINS`.
Auth `JWT_ACCESS_TTL_SECONDS`, `REFRESH_TOKEN_TTL_SECONDS`, `BCRYPT_ROUNDS`, `BOOTSTRAP_ADMIN_EMAIL/PASSWORD/NAME`, `ALLOWED_EMAIL_DOMAINS`
(default `rub.edu.bt`: only `@rub.edu.bt` addresses, including subdomains, can register or be given accounts).
Exam session `SESSION_RETENTION_HOURS`. Answer submission `SUBMISSION_GRACE_SECONDS`, `DEADLINE_SWEEP_INTERVAL_MS`, `OUTBOX_REPUBLISH_AFTER_SECONDS`.
Auto-grading `GRADING_PREFETCH`, `GRADING_SIMULATED_DELAY_MS`. Proctoring `PROCTORING_FLAG_THRESHOLD`. Frontend `API_GATEWAY_URL`.

## Frontend development

```bash
npm install
npm run dev -w frontend      # http://localhost:5173, proxies /api to the gateway on :8080
```
(Stop the `frontend` container first, or set `FRONTEND_PORT` to free port 5173.)
