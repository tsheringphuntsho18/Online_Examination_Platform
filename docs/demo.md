# Final demo runbook

The 6 demonstration steps of the proposal (§8), with commands, the browser tabs to have open and the expected result
of each step. About 25 minutes. Order is chosen so the slow parts overlap: the step-2 commit goes in early (CI takes a
few minutes), and step 6 runs while the HPAs scale down.

> **Laptop limits (read once):** the cluster is one laptop (12 vCPU / 8 GB Docker VM). 500 virtual students run end to
> end and lose nothing, but the laptop's CPU saturates: latency rises to seconds and a few requests time out
> (docs/capacity-plan.md). For the live demo use **250** (`make load-250`: every student gets in, ≈ 0.1 % errors, the HPAs
> visibly scale; latency is above the thresholds during the start surge) or **100** (`make load-100`: all thresholds pass).
> Present the 500 run from `load-tests/results/` and `docs/images/load-500-*.png`. Close browsers and other heavy apps
> before step 3: the laptop steals CPU from the VM (steal 6–26 % in the runs).

## Pre-demo checklist (T − 30 min)

| ✔ | Check | Command / where | Expected |
|---|---|---|---|
| ☐ | Docker Desktop at 8 GB, nothing else heavy running | Docker Desktop → Resources | 8 GB, 12 CPUs |
| ☐ | Cluster warm, everything healthy | `kubectl -n argocd get applications` | 35 × Synced / Healthy |
| ☐ | All pods ready, images pulled | `kubectl get pods -A \| grep -v Running \| grep -v Completed` | nothing (or only Completed jobs) |
| ☐ | k6 image on the nodes | `docker exec exam-cluster-worker crictl images \| grep k6` | `grafana/k6 2.4.0` (else `scripts/kind-side-load.sh grafana/k6:2.4.0`) |
| ☐ | HTTPS + trusted CA | `make trust-ca`, open https://exam.local | padlock, login page |
| ☐ | Demo data | `make seed-k8s` | teacher1, student01…10, DSO202 course, quiz with an open window |
| ☐ | Load-test data, window opens on time | `make seed-load` (or `OPEN_AT=+20m make seed-load`) | 500 students exist; prints the window times |
| ☐ | Clocks | `date -u` on the laptop vs `kubectl -n exam-app exec deploy/api-gateway -- date -u` | same minute (exam windows and deadlines are server time) |
| ☐ | Port-forwards (one terminal each) | `make grafana`, `make jaeger`, `kubectl -n argocd port-forward svc/argocd-server 8443:443` | listening |
| ☐ | Grafana time range | Application dashboard → Last 15 minutes, refresh 10 s; k6 test = All | panels live |
| ☐ | `scripts/ha-test.sh spread` | terminal | critical services: one pod per worker |
| ☐ | Rehearsal screenshots ready | `screenshots/` + `load-tests/results/` | fallback material (below) |

### Browser tabs (in this order)

1. https://exam.local as **teacher1@rub.edu.bt** (Teacher#123)
2. https://exam.local in a private window as **student01@rub.edu.bt** (Student#123)
3. ArgoCD https://localhost:8443 (admin / `kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d`)
4. GitHub → repository → Actions
5. Grafana http://localhost:3000 → Dashboards → Exam Platform → **Application** (admin / `kubectl -n monitoring get secret grafana-admin -o jsonpath='{.data.admin-password}' | base64 -d`)
6. Jaeger http://localhost:16686
7. Grafana → Explore (Loki)

### Terminals

- T1: `kubectl get hpa -n exam-app -w`
- T2: free (load test, chaos)
- T3: `kubectl get pods -n exam-app -o wide -w` (optional)

## Step 1: a teacher creates an exam, a student takes and submits it (≈ 5 min)

1. Tab 1 (teacher): **Exams → New exam**, 3-step builder: course DSO202, title "Live demo exam", 10 min, pick 5
   questions → Publish → **Schedule** a window starting now, ending in 30 min.
2. Tab 2 (student): the dashboard shows the open window → **Start exam** → briefing → **Begin exam**. Answer 3 questions,
   and watch the status go "Saving… → All changes saved" (autosave). Reload the page: the answers and the timer are restored.
3. **Submit** → review modal → confirm. "Submitted" screen.
4. Tab 1: **Grading** shows the submission (auto-graded MCQ/TF; short answers in the manual queue). Grade one, then **Publish results**.
5. Tab 2: **Results** shows the score with per-question feedback.

Expected: everything works; the result appears within seconds of publishing. Keep the attempt id (URL) for step 6.

## Step 2: commit a visible change → CI → ArgoCD deploys it (start now, check back after step 3)

```bash
sed -i "s/RELEASE = 'v1.0'/RELEASE = 'v1.1'/" frontend/src/version.js
git commit -am "demo: release label v1.1" && git push
```

- Tab 4 (Actions): the workflow builds **only `frontend`** (path filter), pushes `ghcr.io/…/frontend:<sha>`, then the
  `bump` job commits `deploy: frontend -> <sha> [skip ci]`.
- Tab 3 (ArgoCD): within ≈ 60 s of the bump the `frontend` Application goes OutOfSync → Syncing → Healthy (new ReplicaSet).
- Tab 2: reload: the sidebar footer shows **v1.1**.

Expected: 4–6 min end to end; no other service is rebuilt or restarted.

## Step 3: hundreds of students start an exam at once; show the load in Grafana (≈ 11 min run, start it now)

```bash
make load-250     # or make load-100 (all thresholds) / make load-500 (laptop saturates; see the note at the top)
```

- The script seeds a fresh window, starts the k6 Job in the cluster and prints the test id.
- Tab 5 (Grafana, Application dashboard): row **Load test (k6)**: virtual students climb to 250 in 60 s (start surge).
  k6 requests/s by type: login/start spike, then steady autosaves, then the submit spike in the last 2 minutes.
  p95 by type, failed requests ≈ 0. Row **Overview / HTTP**: request rate per service, 5xx ratio, p95; **Exam flow**:
  active exam sessions → 250, answer saves/s, grading.queue.

Expected (250): every student starts and submits, errors ≈ 0.1 %, `lost submissions: 0` printed at the end (k6 vs the database).

## Step 4: Kubernetes adds replicas, then scales them back down

- T1 (`kubectl get hpa -n exam-app -w`): **exam-session-service** `TARGETS` rises past 100/100 → replicas 2 → 3 → 4
  from ≈ 90–105 s after the start (250 active attempts ÷ 100 per pod; graph: `docs/images/load-500-replicas.png`). Grafana panel "Replicas during the test" shows the
  steps.
- In the last 2 minutes (deadline surge) **auto-grading-service** scales 1 → 2–3 on `grading_queue_ready`.
- **answer-submission-service** (`x/10` saves/s per pod) scales 2 → 3 about 2 min in; **api-gateway** shows its CPU
  (`cpu: x/350m`) and stays at 2 on the laptop.
- After the run: about 2 min after the last attempt ends (120 s stabilization), exam-session goes back to 2 and
  auto-grading to 1.

## Step 5: delete pods during the load test; the exam continues

While k6 is in its steady phase (minutes 2–6):

```bash
./scripts/chaos.sh          # deletes random exam-session / answer-submission / auto-grading pods, restarts Redis once
# or by hand:
kubectl -n exam-app delete pod -l app.kubernetes.io/name=exam-session-service --field-selector=status.phase=Running --wait=false | head -1
```

- T3 / ArgoCD tree: the pod terminates and a replacement starts; the other replica keeps serving (PDB, spread over workers).
- Chaos prints "active exam sessions before/after" around the Redis restart: the count is the same (AOF persistence).
- Grafana: k6 failed requests stay ≈ 0 (the gateway retries a reset keep-alive socket; the frontend retries autosaves).
- At the end of the run: `lost submissions: 0`.

Expected: the exam continues; every acknowledged answer and submission is kept (`lost submissions: 0`). On the laptop
the error ratio rises during the Redis restart (exam starts need Redis) and when the VM saturates: see the 500 + chaos run in
docs/capacity-plan.md.

## Step 6: trace one submission across services and jump to its logs (while the HPAs scale down)

1. Tab 6 (Jaeger): Service `api-gateway`, Operation `POST /api/submissions/:id/submit` → Find Traces → open the latest
   (or the step-1 one). The trace spans **api-gateway → answer-submission → RabbitMQ → auto-grading → result →
   notification (+ analytics-audit)**: ~70 spans, 10 services.
2. Copy the trace id. Tab 7 (Grafana Explore, Loki): `{namespace="exam-app"} |= "<trace id>"` → one log line per service.
   Click a line → **View trace in Jaeger**: the same trace opens beside the logs (split view).
3. In that trace view, open the span `submission.finalize` → **Related logs** → back to Loki, filtered to the trace.

Back to T1: the HPAs are back at their minimum. End of the demo.

## Fallback plan

| If … | Then |
|---|---|
| the cluster is unhealthy at T − 30 | `make cluster-down && make cluster-up && kubectl apply -f argocd/root-app.yaml` takes 15–25 min with images cached; otherwise present from the fallback material |
| CI is slow or GitHub is down (step 2) | show screenshots `p2-40…p2-42` (CI builds only the changed service, tag-bump commit) and `p2-13` (only that service redeployed) |
| the load test misbehaves (steps 3–5) | show `load-tests/results/<run>/` (k6 summary, db-check: 0 lost, capacity.md) + `docs/images/*.png` (Grafana panels from the recorded runs) + `p3-51…p3-54` (HPA scale up/down) + `p4-30…p4-32` (pod kill, rollout, drain) |
| Jaeger has no trace | traces are in memory: run `make smoke-k8s` (40 s) to create fresh ones; or show `p3-30…p3-34` |
| the whole live demo fails | play the screen recording of the rehearsal (record it with GNOME's screen recorder, Ctrl+Shift+Alt+R, during the final rehearsal) and walk through `docs/capacity-plan.md` |

## After the demo

```bash
sed -i "s/RELEASE = 'v1.1'/RELEASE = 'v1.0'/" frontend/src/version.js && git commit -am "demo: reset release label" && git push
kubectl -n load-test delete jobs --all
```
