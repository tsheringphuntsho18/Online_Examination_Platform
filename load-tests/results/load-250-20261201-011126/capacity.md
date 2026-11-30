# Capacity figures — 250 VUs

k6: 12201 requests (20.3/s), failed 0.11 %, submits ok 250 / failed 0, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 2732 |
| list_exams | 1137 |
| start | 2760 |
| questions | 846 |
| autosave | 1392 |
| proctor | 1379 |
| submit | 458 |
| poll | 199 |
| result | 114 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 250 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| api-gateway | 2 | 2 | - s | - s | - s |
| exam-session-service | 2 | 3 | 105 s | 555 s | 450 s |
| answer-submission-service | 2 | 3 | 135 s | 615 s | 480 s |
| auto-grading-service | 1 | 1 | - s | - s | - s |

grading.queue peak backlog: 0

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 583 | 0.00 % | 2240 | 0.158 / 1.328 | 127 |
| answer-submission-service | 11198 | 0.04 % | 3248 | 0.381 / 0.752 | 207 |
| api-gateway | 12855 | 0.00 % | 5585 | 0.331 / 0.606 | 135 |
| exam-session-service | 1493 | 0.00 % | 2219 | 0.138 / 0.503 | 200 |
| scheduling-service | 675 | 0.15 % | 1525 | 0.053 / 0.303 | 68 |
| exam-management-service | 686 | 0.00 % | 1637 | 0.05 / 0.225 | 64 |
| course-service | 678 | 0.00 % | 218 | 0.034 / 0.185 | 63 |
| user-service | 410 | 0.00 % | 175 | 0.029 / 0.138 | 61 |
| proctoring-service | 961 | 0.00 % | 2095 | 0.063 / 0.137 | 65 |
| question-bank-service | 655 | 0.00 % | 600 | 0.037 / 0.129 | 61 |
| analytics-audit-service | 182 | 0.00 % | 675 | 0.034 / 0.101 | 58 |
| auto-grading-service | 182 | 0.00 % | 201 | 0.035 / 0.099 | 62 |
| result-service | 437 | 0.00 % | 394 | 0.037 / 0.082 | 59 |
| notification-service | 181 | 0.00 % | 160 | 0.026 / 0.058 | 59 |
| manual-grading-service | 182 | 0.56 % | 1525 | 0.029 / 0.042 | 61 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.0 | 10 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 52 % / 91 % | 92 % |
| 172.20.0.3:9100 | 52 % / 89 % | 92 % |
| 172.20.0.4:9100 | 52 % / 89 % | 92 % |
