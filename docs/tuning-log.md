# Tuning log (Phase 5)

Every change below comes from a k6 run (`scripts/k6-run.sh`, results in `load-tests/results/<testid>/`). Each change
lists the evidence, the value before and after, and the effect measured in the next run. Values live in the Helm
values (Git → ArgoCD). Run conditions: Kind on one laptop (12 vCPU / 8 GB Docker VM shared by 3 nodes), k6 in-cluster
(namespace `load-test`) through the Ingress, exam of 20 questions, 8-minute attempts, autosave every ~10 s.

## Baseline (Phase 4 settings)

| Run | Result | Key figures |
|---|---|---|
| `load-100-20261130-224133` | **PASS** | 5 078 req, 0 % failed; p95 login 696 ms, start 875 ms, autosave 54 ms, submit 81 ms; 100/100 submitted, 2 000 answers stored; no HPA scaled (gateway peak 0.42 cores) |
| `load-250-20261130-225205` | **FAIL** | only **120 of 250** students got in: 130 logins refused with 429 by the gateway's auth limiter (`gateway_rate_limited_total{limiter="auth"}`); `http_req_failed` 2.12 %; login p95 1 982 ms; auth-service CPU peak 0.62 cores (2 pods × 500m limit); 0 lost submissions |

## Changes

| # | Setting | Before | After | Evidence | Effect (next run) |
|---|---|---|---|---|---|
| 1 | api-gateway `AUTH_RATE_LIMIT_MAX` (public auth endpoints, per IP per minute) | 60 | 1 000 | 250 run: 130 of 250 logins → 429. All k6 VUs share one source IP, as a real class does behind a campus NAT, and an exam start puts the whole class through login within a minute. | 250 run `load-250-20261130-230627`: **all 250 students in**, 0 % failed, 0 rate-limited |
| 2 | auth-service CPU limit | 500m | 1 (request unchanged 50m) | Login = bcrypt (10 rounds, ≈ 80 ms CPU each). 250 run: auth peaked at 0.62 cores and login p95 reached 2 s. 500 logins in 60 s need ≈ 0.7–1 core; bcrypt runs on libuv's thread pool, so one pod can use > 1 core. | 250 run: login p95 1 982 → 1 144 ms, auth used up to 1.02 cores (it had been throttled) |
| 3 | api-gateway and answer-submission CPU limit | 500m | 1 | 500 run `load-500-20261130-231732`: CFS throttling in **26 %** (gateway) and **18 %** (answer-submission) of CPU periods while the VM still had ~2.7 idle vCPUs; every autosave passes through both. | **Worse → reverted (#4).** 500 run `load-500-20261130-233324`: 31.0 req/s (was 34.7), failed 4.83 % (was 1.78 %), p95 autosave 8.4 s (was 4.8 s); VM idle 23 % → 9 %, steal 12.6 %. With no spare CPU on the VM, unthrottled pods only took CPU from the others. |
| 4 | api-gateway and answer-submission CPU limit | 1 | 500m (back) | #3 made the 500 run worse; on a CPU-saturated host the limit protects the rest of the platform. On a real cluster with headroom, #3 is right (see capacity-plan.md). | see the next runs |
| 5 | api-gateway: fixed 2 replicas → **HPA on CPU** (min 2, max 4, `AverageValue 350m`); resource metrics API served by Prometheus Adapter (`rules.resource`, no metrics-server on Kind) | 2 replicas | 2–4 | 350 run `load-350-20261201-002143`: the gateway was CPU-throttled in **32.5 %** of periods while the VM still had **22 % idle**: the gateway, which every request crosses, is the **first bottleneck**. Postgres was not (4 % throttled, 0.38 cores, 53 connections). Scale out (more 500m pods) instead of up (#3 showed that a bigger limit only steals CPU when there is none). | 350 run `load-350-20261201-003757`: could not act: the gateway pods were restarted by their liveness probe (#7), and the HPA got no CPU metrics for unready pods |
| 6 | answer-submission HPA target `answer_saves_per_second` | 50 per pod | **10 per pod** | Same run: ≈ 10 saves/s per pod with 18 % throttling, so a 500m pod saturates at ≈ 10–12 saves/s and the 50/s target could never trigger (the HPA stayed at 2). This changes the Phase 4 decision (keep 50/s, untested on the laptop) now that in-cluster k6 data exists. | same run: did not scale (load never reached the pods: gateway restarts) |

## The 500-VU run and the laptop limit

`load-500-20261130-231732` (after changes 1–2) **missed the thresholds**: 449 of 500 students started (51 journeys
failed on time-outs, `http_req_failed` 1.78 %), p95 login 9.8 s, start 6.8 s, autosave 4.8 s, submit 4.2 s. **Every
submission that was acknowledged is in the database** (449/449, 8 946 answers, 0 lost). exam-session scaled 2 → 5 at
+60 s as designed, and auto-grading scaled 1 → 2 for the deadline surge (backlog peak 37).

The bottleneck is the laptop's CPU, not one service. node-exporter on the VM during the run:

| CPU mode | share of 12 vCPU | what |
|---|---|---|
| user | 33 % (4.0) | pods: exam-app 2.1 cores, kube-system 0.6, monitoring 0.58, exam-data 0.42, ArgoCD 0.21, k6 0.16, ingress 0.1 |
| system | 17 % (2.1) | kernel networking for every hop (Ingress → gateway → service → Postgres, OTLP export) |
| iowait | 11 % (1.3) | disk: Postgres commits every autosave to disk, plus the Prometheus and Loki WAL |
| **steal** | **11 % (1.3)** | **the host takes CPU back from the VM (desktop, editor)** |
| idle | 23 % (2.7) | |

The node CPU peaked at 93 % on all three Kind nodes (they share the one VM). Memory was not the limit: the laptop
stayed at ≈ 1.8 GiB available with no swap growth, while the VM was at 93 % of 7.75 GiB.

| 7 | Liveness probe (all services, exam-lib) | timeout 3 s × 3 (≈ 30 s) | timeout 5 s × 6 (≈ 60 s); readiness timeout 3 → 5 s | 350 run `load-350-20261201-003757`: **44.8 % failed**, 3 835 × 503 from ingress-nginx (no ready gateway). Both gateway pods were killed by the liveness probe ("context deadline exceeded" on `/healthz`) while CPU-starved (steal 19.6 %): the restarted pod needs ~30 s to boot, the survivor takes all traffic and dies the same way, a cascade. A saturated event loop is slow, not stuck (the Phase 4 probe rule). | _pending_ |

### Decision (2026-11-30)

The 500-VU target is not reachable on this laptop: the Docker VM is about 90 % busy at 500 VUs and only ~4.5 of
its 12 vCPUs are pod work. The rest goes to kernel networking, disk waits for durable commits and steal by the host.
Agreed: stay on the laptop and document the gap. Measure the highest passing level and size 500 from the per-100
figures (docs/capacity-plan.md). Trimming monitoring is not the lever: monitoring used 0.58 cores (≈ 5 % of the VM)
in the 500 run. Tracing could not be sampled down either, because demo step 6 needs every submission traced.
