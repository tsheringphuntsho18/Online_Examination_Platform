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
| 1 | api-gateway `AUTH_RATE_LIMIT_MAX` (public auth endpoints, per IP per minute) | 60 | 1 000 | 250 run: 130 of 250 logins → 429. All k6 VUs share one source IP, as a real class does behind a campus NAT, and an exam start puts the whole class through login within a minute. | _pending_ |
| 2 | auth-service CPU limit | 500m | 1 (request unchanged 50m) | Login = bcrypt (10 rounds, ≈ 80 ms CPU each). 250 run: auth peaked at 0.62 cores and login p95 reached 2 s. 500 logins in 60 s need ≈ 0.7–1 core; bcrypt runs on libuv's thread pool, so one pod can use > 1 core. | _pending_ |
