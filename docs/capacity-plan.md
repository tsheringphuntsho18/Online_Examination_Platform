# Capacity plan

Design target (proposal §5.5): **500 concurrent students**. Method: a realistic exam journey in k6, run **inside the
cluster** through the Ingress, at 100, 250, 350 and 500 virtual students. Each student: login → list exams → start →
questions → an autosave every ~10 s → 3 proctoring events → submit (≈ 90 % in the last 2 minutes) → poll.
Exam of 20 questions, 8-minute attempts, all students start within 60 s. After every run the database is checked against
k6 (submissions acknowledged = submissions stored). Raw results: `load-tests/results/<run>/`; how the settings were
tuned: [tuning-log.md](tuning-log.md); graphs: `docs/images/`.

**Test bed:** Kind on one laptop. 3 nodes share one Docker VM with **12 vCPU / 8 GB**, together with the monitoring
stack, ArgoCD and the k6 load generator itself. Thresholds: `http_req_failed` < 1 %, p95 autosave < 800 ms, p95
start / submit < 1.5 s, zero lost submissions.

## Summary

| Students | Result | Why |
|---|---|---|
| 100 | ✅ all thresholds pass | p95 autosave 148 ms, start 823 ms, submit 171 ms; 0 errors |
| 250 | ⚠️ errors 0.11 %, every student in, 0 lost; p95 start (2.8 s) and autosave (1.4 s) over the limit | the VM averaged 52 % CPU but peaked at ≈ 90 % in the start surge (one earlier 250 run, before tuning #5–7, passed with autosave p95 161 ms) |
| 350 | ❌ 2.15 % errors, p95 autosave 5.4 s | the VM at 85 % average CPU |
| 500 | ❌ 5.55 % errors, only 362 of 500 got in within the time-outs | the VM at 92 % average, 99 % peak: the laptop is the limit |
| 500 + chaos | ❌ 17.9 % errors | as 500, plus a Valkey restart and 6 pod deletions on a VM with 3 % idle and 26 % steal |

**In every run, including 500 with chaos: 0 lost submissions and 0 lost answers.** Every acknowledged submit is in
the database. Students whose submit timed out were submitted by the server at their deadline, with their saved answers.

**Expected limit of this cluster (one 12-vCPU / 8 GB laptop): ≈ 250 concurrent students within the thresholds.**
500 students need about 2× the CPU of this machine (see [Sizing for 500](#sizing-for-500-students)).

## Results per load level (final configuration)

Runs: `load-100-20261201-010027`, `load-250-20261201-011126`, `load-350-20261201-012209`, `load-500-20261201-013337`,
`load-500-20261201-014445-chaos`. Times are seconds after the k6 start; the load ramps up in the first 60 s, and the
attempts end at ≈ 600 s.

| | 100 | 250 | 350 | 500 | 500 + chaos |
|---|---|---|---|---|---|
| requests (req/s) | 4 991 (8.3) | 12 201 (20.3) | 15 382 (25.6) | 13 817 (23.0) | 10 811 (18.0) |
| failed requests | **0 %** | **0.11 %** | 2.15 % | 5.55 % | 17.9 % |
| students started / submitted | 100 / 100 | 250 / 250 | 350 / 349 (+1 at deadline) | 362 / 349 (+13 at deadline) | 269 / 236 (+33 at deadline) |
| **lost submissions** | **0** | **0** | **0** | **0** | **0** (5 stored whose response timed out) |
| p95 login | 805 ms | 2.7 s | 1.5 s | 25 s | 23 s |
| p95 start | **823 ms** | 2.8 s | 1.6 s | 23 s | 40 s |
| p95 autosave | **148 ms** | 1.4 s | 5.4 s | 13.8 s | 8.0 s |
| p95 submit | **171 ms** | **458 ms** | 5.2 s | 7.0 s | 8.9 s |
| exam-session replicas (scale-up → back to min) | 2 | **2 → 4** (105 s → 555 s) | 2 → 4 (90 s → 600 s) | 2 → 4 (90 s → 630 s) | 2 → 3 (105 s → 630 s) |
| answer-submission replicas | 2 | **2 → 3** (135 s → 615 s) | 2 → 3 (120 s → 615 s) | 2 → 3 (195 s → 630 s) | 2 |
| auto-grading replicas | 1 | 1 | 1 → 2 (540 s → 660 s) | 1 → 2 (510 s → 645 s) | **1 → 6** (510 s) |
| api-gateway replicas (CPU HPA) | 2 | 2 | 2 | 2 | 2 |
| grading.queue backlog peak | 0 | 0 | 29 | 24 | **158** |
| VM CPU average / peak | 34 % / 61 % | 52 % / 91 % | 85 % / 97 % | 92 % / 99 % | 93 % / 99 % |
| VM memory peak | 90 % | 92 % | 93 % | 94 % | 93 % |

CPU and memory per critical service (sum over its pods; average / peak cores, peak MiB):

| Service | 100 | 250 | 350 | 500 |
|---|---|---|---|---|
| api-gateway | 0.19 / 0.35 · 128 | 0.33 / 0.61 · 135 | 0.46 / 0.70 · 142 | 0.23 / 0.47 · 180 |
| auth-service | 0.09 / 0.61 · 122 | 0.16 / 1.33 · 127 | 0.17 / 1.46 · 128 | 0.16 / 1.00 · 135 |
| exam-session-service | 0.07 / 0.27 · 122 | 0.14 / 0.50 · 200 | 0.20 / 0.59 · 245 | 0.14 / 0.43 · 233 |
| answer-submission-service | 0.19 / 0.34 · 132 | 0.38 / 0.75 · 207 | 0.48 / 0.86 · 213 | 0.19 / 0.40 · 218 |
| auto-grading-service | 0.03 / 0.06 · 58 | 0.04 / 0.10 · 62 | 0.08 / 0.36 · 123 | 0.12 / 0.32 · 127 |
| all exam-app services (avg CPU · sum of peak memory) | 0.87 · 1.18 GiB | 1.43 · 1.33 GiB | 1.87 · 1.46 GiB | 1.25 · 1.49 GiB |

At 500 the services' CPU is *lower* than at 350: they were waiting for CPU that the saturated VM could not give.

### Time to scale

- **exam-session:** first step 90–105 s after the start (attempts register within the first minute, then the metric
  pipeline adds ≈ 30–45 s: 15 s scrape, 30 s adapter relist, 15 s HPA sync), then the second step ≈ 60 s later.
  Pods are Ready ≈ 30 s after creation.
- **answer-submission:** 120–195 s (the save rate builds up after the starts).
- **auto-grading:** at the deadline surge (510–540 s), on `grading.queue` depth; the backlog of 24–29 cleared within
  ≈ 2 min (158 with chaos, when auto-grading pods were deleted: it scaled to the maximum of 6).
- **Scale-down:** back to the minimum ≈ 2 min after the load stops (120 s stabilization window, then 50 % per 30 s).

Graphs (Grafana, recorded runs): `docs/images/load-{100,250,500,500-chaos}-*.png`: k6 requests by type, k6 p95 by
type, k6 failed ratio, replicas, active exam sessions, answer saves/s, grading.queue, p95 per service, node CPU, CPU and
memory by service.

![Replicas during the 500-student run](images/load-500-replicas.png)
![k6 requests per second by type, 250 students](images/load-250-k6-requests-by-type.png)
![VM CPU during the 500-student run](images/load-500-node-cpu.png)

## Derived figures (from the unsaturated runs, 100 and 250)

**Load per 100 concurrent students:** ≈ **8 requests/s** on average (autosave ≈ 6/s, the rest login/start/proctoring/
polling). The exam start puts ≈ 100 logins + 100 starts per minute through auth and exam-session. The deadline puts ≈ 45
submits per minute into `grading.queue`.

| Service, per 100 students | Replicas needed | CPU average | CPU peak | Memory per replica |
|---|---|---|---|---|
| api-gateway | 0.5 (2 minimum for HA) | 0.13 cores | 0.25 cores | ≈ 65 MiB |
| auth-service | 0.5 at exam start (2 minimum) | 0.06 cores | **0.55 cores** (bcrypt, login surge) | ≈ 65 MiB |
| exam-session-service | **1** (HPA target 100 active attempts per pod) | 0.06 cores | 0.2 cores | ≈ 60 MiB |
| answer-submission-service | **1** (HPA target 10 saves/s per pod; ≈ 6–10 saves/s per 100 students) | 0.15 cores | 0.3 cores | ≈ 70 MiB |
| auto-grading-service | 0.25 at the deadline surge (HPA on queue depth, 20 per pod) | 0.02 cores | 0.1 cores | ≈ 60 MiB |
| all 15 services | – | **≈ 0.4 cores** + 0.5 base | ≈ 1.9 cores (start surge) | ≈ 1.2 GiB base + ≈ 0.25 GiB per 100 |

**Whole laptop VM, per 100 students:** ≈ **1.5 vCPU** on top of ≈ 2.5 vCPU of fixed cost (control plane, ArgoCD,
monitoring, data layer, kernel). Only ≈ 40 % of the VM's busy time was pod CPU. The rest: kernel networking for each
hop (17–24 %), disk waits for Postgres's durable commits and the monitoring WAL (10–11 %), and **steal by the host**
(6–26 %, depending on what else ran on the laptop).

**Bottlenecks, in the order they were found** (each fixed or measured, see tuning-log.md):

1. **Gateway login rate limit** (60/min per IP): a class behind one NAT could not log in. → 1 000/min (#1).
2. **auth-service CPU** (bcrypt): login p95 2 s at 250. → 1-core limit (#2).
3. **api-gateway CPU** (every request crosses it): throttled 26–32 % at 2 × 500m. → HPA on CPU (#5); a bigger limit (#3)
   made things worse on a saturated host and was reverted (#4).
4. **answer-submission HPA target** (50/s per pod) never reached: a 500m pod saturates at ≈ 10 saves/s. → target 10 (#6).
5. **Liveness probes under CPU starvation** restarted the gateway in a cascade (503s). → tolerant liveness (#7).
6. **The host's CPU (12 vCPU shared by 3 nodes, monitoring and k6)**, the remaining limit: ≈ 250 students.

## Sizing for 500 students

From the per-100 figures × 5, with headroom for the start surge (all students at once) and for losing one node:

| Component | Sizing for 500 | Current HPA / setting |
|---|---|---|
| api-gateway | 4–6 pods × 500m (peak ≈ 1.3 cores) | HPA 2–4 on CPU → raise max to 6 |
| auth-service | 3 pods × 1 core for the login minute (≈ 2.75 cores of bcrypt), or stagger exam starts by 2–3 min | 2 replicas → HPA 2–4 on CPU |
| exam-session-service | 5 pods (500 ÷ 100) + 1 spare | HPA 2–10 ✓ |
| answer-submission-service | 5–6 pods (≈ 50 saves/s ÷ 10) | HPA 2–8 ✓ |
| auto-grading-service | 2–3 pods at the deadline surge | HPA 1–6 ✓ |
| other 10 services | 2 each (HA) | 1 on the laptop |
| **app tier total** | ≈ 4 cores average, **≈ 10 cores** in the start surge; ≈ 3.5 GiB | |
| data layer | Postgres 2 cores / 2 GiB (+ replica); Valkey 0.5 core; RabbitMQ 1 core / 1 GiB | |
| monitoring | ≈ 2 cores / 4 GiB | |
| **cluster** | **≈ 16–20 vCPU / 24 GiB over 3 worker nodes** (e.g. 3 × 8 vCPU / 16 GB), able to lose one node; managed control plane | laptop: 12 vCPU / 8 GB for everything |

### Production changes

- **Managed PostgreSQL** with a synchronous standby (failover, backups with point-in-time recovery) and **PgBouncer**
  in front (13 databases × pods × pool 5 grows quickly as HPAs scale out).
- **Redis/Valkey with Sentinel** (or a managed Redis): live exam sessions survive a primary loss without the 1–2 min
  restart seen in the chaos run.
- **RabbitMQ: 3 nodes with quorum queues**, so the event bus survives a node loss.
- **Cluster autoscaler**: the HPAs add pods; on a laptop they compete for a fixed 12 vCPU. In the cloud, pending pods
  trigger new nodes.
- Separate node pools: monitoring and the load generator off the application nodes; a horizontally scaled ingress
  controller.
- **Stagger exam starts** (e.g. 3 groups × 2 min) or pre-authenticate students: login (bcrypt) is the most expensive
  request, and it all lands in the first minute.
- Raise the per-pod CPU limits for the gateway and answer-submission to 1 core where the nodes have headroom (#3 is right
  on a real cluster), and keep the CPU-based HPA on the gateway.
