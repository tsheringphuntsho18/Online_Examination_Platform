# Screenshots — Phase 2 (Kubernetes, Helm, GitOps)

Real captures taken on 2026-11-30 from the running Kind cluster: terminal shots are the actual GNOME Terminal window with the
commands typed and run live; browser shots are the actual Google Chrome window (clean profile). Suggested figure captions below.

## Cluster and workloads (terminal)

| File | Caption |
|---|---|
| `p2-01-kind-cluster-nodes.png` | Kind cluster `exam-cluster`: one control-plane node (labelled `ingress-ready`) and two workers, Kubernetes v1.36. |
| `p2-02-namespaces.png` | Namespaces: `exam-app` (services + frontend), `exam-data` (Postgres, RabbitMQ, Valkey), `monitoring` (Phase 3), `argocd`, and the infrastructure namespaces. |
| `p2-03-argocd-applications.png` | All 26 ArgoCD Applications Synced and Healthy. |
| `p2-04-exam-app-pods.png` | The 15 microservices and the frontend running, spread across both worker nodes. |
| `p2-05-data-layer.png` | Data layer: CloudNativePG Postgres cluster, RabbitMQ (Cluster Operator) and Valkey, each with a PersistentVolumeClaim. |
| `p2-06-postgres-databases.png` | One database per service, declared as CloudNativePG `Database` resources (`<service>_db`, owned by `<service>_user`). |
| `p2-07-sealed-secrets.png` | Secrets are committed only as encrypted SealedSecrets; the controller decrypts them in the cluster (SYNCED = True). |
| `p2-11-ingress.png` | Ingress on `exam.local`: `/api` routes to the API gateway, `/` to the frontend; the gateway's `x-served-by` header is visible. |

## Packaging and GitOps (terminal)

| File | Caption |
|---|---|
| `p2-08a-repo-layout-charts.png` | Helm layout: library chart `exam-lib`, one chart per service, `frontend`, umbrella `exam-platform`, data-layer charts. |
| `p2-08b-repo-layout-argocd-infra.png` | GitOps layout: app-of-apps `root-app.yaml`, AppProject, infrastructure Applications, services ApplicationSet; Kind and vendored manifests under `infra/`. |
| `p2-09-helm-lint.png` | All 17 charts pass `helm lint`. |
| `p2-10-auth-service-values.png` | A service chart holds only values (image, replicas, port, env, resources, feature flags); every template comes from `exam-lib`. |
| `p2-12-git-history.png` | Git history: CI's `[skip ci]` commits bump image tags; these commits are what ArgoCD deploys. |
| `p2-13-gitops-rollout-images.png` | After changing only the gateway (and frontend): those two run the new image `8932791`; every other service still runs `f1b0a77`, and `auth-service`/`user-service` kept their earlier pods. |

## Demonstrations (terminal, run live)

| File | Caption |
|---|---|
| `p2-14-self-heal-demo.png` | Self-heal: a manual `kubectl scale` to 3 replicas is reverted by ArgoCD to the value in Git within 4 seconds. |
| `p2-15-postgres-persistence-demo.png` | Persistence: the Postgres pod is deleted; CloudNativePG recreates it (new pod UID) on the same PVC, and a user created before the deletion still logs in. |
| `p2-16-smoke-k8s.png` | End-to-end smoke test: all 40 steps of the exam flow pass through `http://exam.local` on the cluster. |

## ArgoCD UI (browser)

| File | Caption |
|---|---|
| `p2-20-argocd-applications-ui.png` | ArgoCD v3.6.1: all Applications Healthy and Synced, auto-synced from the GitHub repository. |
| `p2-21-argocd-root-app-of-apps.png` | The root app-of-apps: one root Application manages the infrastructure Applications, the services and the frontend. |
| `p2-22-argocd-api-gateway-tree.png` | The api-gateway Application's resources (ConfigMap, Service, ServiceAccount, Deployment, Ingress); two ReplicaSets show the rollout triggered by the CI tag-bump commit. |
| `p2-23-argocd-postgres-tree.png` | The Postgres Application: the CloudNativePG `Cluster`, per-service `Database` resources, and the pod, PVC and services the operator creates. |

## Application on Kubernetes (browser, `http://exam.local`)

| File | Caption |
|---|---|
| `p2-30-app-login-exam-local.png` | Login page served from the cluster through ingress-nginx. |
| `p2-31-app-student-dashboard.png` | Student dashboard: open exam window with a live countdown, results and notifications. |
| `p2-32-app-exam-briefing.png` | Pre-exam briefing (the timer starts only on "Begin exam"). |
| `p2-33-app-exam-in-progress.png` | Exam in progress: server-synced timer, question palette, autosave confirmation. |
| `p2-34-app-teacher-dashboard.png` | Teacher dashboard: items that need attention, and live exam windows. |
| `p2-35-app-exam-overview.png` | Exam overview: statistics, score distribution and question difficulty. |
| `p2-36-app-admin-audit-log.png` | Admin audit log: actions from every service, recorded via RabbitMQ (the trace column fills in once tracing is enabled in Phase 3). |

## CI/CD (browser, GitHub)

| File | Caption |
|---|---|
| `p2-40-github-actions-only-changed-services.png` | GitHub Actions: a push changing only the gateway and frontend builds only those two images, then the `bump` job commits the new tag. |
| `p2-41-github-commits-tag-bumps.png` | Commit history on `main`, with the bot's `[skip ci]` tag-bump commits. |
| `p2-42-github-tag-bump-diff.png` | A tag-bump commit: CI changes only `image.tag` in the charts; ArgoCD deploys it. |
| `p2-43-ghcr-packages.png` | The 16 public container images in GitHub Container Registry. |

# Screenshots — Phase 3 (observability and autoscaling)

Real captures from the running Kind cluster (GNOME Terminal and Google Chrome), 2026-11-30.

## GitOps (browser)

| File | Caption |
|---|---|
| `p3-01-argocd-monitoring-apps.png` | The 7 monitoring Applications in ArgoCD, all Healthy and Synced. The community charts come from their OCI registries at pinned versions (kube-prometheus-stack 93.3.0, Loki 7.6.0, Alloy 1.16.0, OTel Collector 0.178.3); `exam-monitoring` is the local chart (alerts, dashboards, scrape configs). |

## Metrics and alert rules (browser)

| File | Caption |
|---|---|
| `p3-10-prometheus-targets.png` | Prometheus scrapes every microservice through the ServiceMonitors generated by `exam-lib`: `up{namespace="exam-app"}` = 1 for all 15 services (16 series: exam-session has 2 replicas). |
| `p3-11-prometheus-alert-rules.png` | The `exam-platform` PrometheusRule loaded in Prometheus: HTTP 5xx ratio, p95 latency, pod restarts, pods not ready, grading.queue backlog, PostgresDown, HPA at max. |

## Tracing (browser)

| File | Caption |
|---|---|
| `p3-31-grafana-loki-to-trace.png` | Grafana Explore → Loki: the log lines of one submission, found by its `trace_id` (7 lines from 7 services). Each JSON line carries `trace_id`, `span_id` and `request_id`. |
| `p3-32-grafana-trace-from-logs.png` | "View trace in Jaeger" (Loki derived field) opens the same trace beside the logs: Explore split Loki \| Jaeger, 71 spans, 10 services. |
| `p3-33-grafana-trace-span-logs-link.png` | Trace → logs: a span (`submission.finalize`) offers "Related logs", which comes from the Jaeger data source's trace-to-logs setting. |
| `p3-34-grafana-trace-to-logs.png` | "Related logs" opens Loki filtered to that trace ID: the same 7 log lines, one per service. |
| `p3-30-jaeger-submission-trace.png` | One exam submission is one trace in Jaeger: 71 spans across 10 services (api-gateway → answer-submission → RabbitMQ → auto-grading → result → notification, plus analytics-audit), exported via the OpenTelemetry Collector. |

## Dashboards (browser, Grafana; JSON in Git)

| File | Caption |
|---|---|
| `p3-20-grafana-application-dashboard.png` | "Exam Platform – Application" after the smoke test: services up, request rate, 5xx ratio, active exam sessions, grading.queue, firing alerts; request rate, 5xx and p95 latency per service; slowest routes. |
| `p3-21-grafana-infrastructure-dashboard.png` | "Exam Platform – Infrastructure": nodes, pods, restarts, node CPU and memory, CPU and memory per service (followed by HPA, PostgreSQL, RabbitMQ and Valkey rows). |

## Alerting (browser)

| File | Caption |
|---|---|
| `p3-40-alertmanager-firing.png` | Alert fired on purpose: PostgreSQL was fenced (stopped), and `PostgresDown` (critical, team exam-platform) went pending in 6 s and firing after its 1-minute `for:`. Alertmanager routes it to the `null` receiver. |
| `p3-42-prometheus-postgresdown-firing.png` | The same alert FIRING in Prometheus (group `exam-platform.data`). |
| `p3-41-alertmanager-resolved.png` | After unfencing, the alert resolved within 16 s; nothing is active for `team="exam-platform"`. |
| `p3-43-prometheus-postgresdown-inactive.png` | `PostgresDown` back to INACTIVE in Prometheus. |

## Autoscaling on custom metrics (terminal)

| File | Caption |
|---|---|
| `p3-50-custom-metrics-raw.png` | Prometheus Adapter serves the custom and external metrics APIs. With 300 active attempts and 3 pods, every exam-session pod reports 100 (the global count divided by the number of pods). |
| `p3-51-hpa-scale-up.png` | Load test (300 real exam attempts): the exam-session HPA scales 2 → 3, reason "pods metric exam_active_sessions above target". |
| `p3-52-hpa-scale-down.png` | After the attempts expire, the HPA waits for its 120 s window and scales back to the minimum of 2 ("All metrics below target"). |
| `p3-54-hpa-auto-grading-scale-down.png` | Once the queue drains, auto-grading scales 6 → 3 → 1 ("All metrics below target"). |
| `p3-53-hpa-all-three-auto-grading-scaled.png` | All three HPAs read real values. 300 submissions at once fill `grading.queue`, and auto-grading scales 1 → 5 → 6 on the external metric `grading_queue_ready`. |

# Screenshots — Phase 4 (high availability and security)

Real GNOME Terminal captures of the commands and test scripts, run live against the Kind cluster on 2026-11-30.

| File | Caption |
|---|---|
| `p4-01-critical-replicas-spread.png` | Critical services (gateway, auth, exam-session, answer-submission): one Ready replica on each worker node; PDB `minAvailable: 1` on each. |
| `p4-10-tls-exam-local.png` | cert-manager local CA → certificate for `exam.local`; HTTP is redirected (308) to HTTPS; TLS 1.3, issuer "Exam Platform Local CA", "SSL certificate verify ok". |
| `p4-11-quotas-limitranges.png` | ResourceQuotas for exam-app, exam-data and monitoring (sized for HPA max + rollout surge), current usage, and the exam-app LimitRange defaults. |
| `p4-12-pod-security-rbac.png` | Pod Security Admission: `restricted` on exam-app and exam-data, `privileged` (warn `restricted`) on monitoring; no ServiceAccount token on any exam-app pod; the read-only `exam-viewer` role can list pods and read logs, but not Secrets, delete or exec. |
| `p4-13-postgres-backup.png` | The `pg-backup` CronJob run on demand: `pg_dump` of all 13 service databases to the `pg-backups` PVC as the read-only `backup_user`. |
| `p4-20-netpol-test.png` | `scripts/netpol-test.sh`: 7 forbidden paths blocked (e.g. gateway → Postgres, a pod outside the namespace → gateway), 9 documented paths allowed (incl. HTTPS via the Ingress and Prometheus scraping). |
| `p4-30-ha-pod-kill-during-smoke.png` | 8 critical pods deleted one at a time while the smoke test ran back-to-back: 4 runs × 40 steps, no failed request. |
| `p4-31-ha-rollout-no-answer-lost.png` | Rolling restart of answer-submission while 10 students autosave: 2 068 saves, 0 lost, 0 failed. |
| `p4-32-ha-drain-during-exam.png` | `kubectl drain` of a worker during an exam: app pods move, the PDBs stop the drain at Postgres and Valkey; every autosave is kept. |
