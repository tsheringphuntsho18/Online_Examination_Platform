# Capacity figures — 100 VUs

k6: 5078 requests (8.5/s), failed 0 %, submits ok 100 / failed 0, thresholds PASS

| request | p95 (ms) |
|---|---|
| login | 696 |
| list_exams | 176 |
| start | 875 |
| questions | 262 |
| autosave | 54 |
| proctor | 57 |
| submit | 81 |
| poll | 24 |
| result | 28 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 100 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| exam-session-service | 2 | 2 | - s | - s | - s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 1 | - s | - s | - s |

grading.queue peak backlog: 0

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| api-gateway | 5438 | 0.00 % | 824 | 0.134 / 0.419 | 124 |
| auth-service | 452 | 0.00 % | 895 | 0.073 / 0.392 | 120 |
| exam-session-service | 754 | 0.00 % | 453 | 0.057 / 0.357 | 125 |
| answer-submission-service | 4742 | 0.00 % | 191 | 0.13 / 0.303 | 133 |
| scheduling-service | 381 | 0.00 % | 197 | 0.029 / 0.146 | 62 |
| exam-management-service | 362 | 0.00 % | 152 | 0.026 / 0.097 | 71 |
| course-service | 361 | 0.00 % | 45 | 0.02 / 0.086 | 64 |
| analytics-audit-service | 183 | 0.00 % | 89 | 0.02 / 0.066 | 56 |
| user-service | 273 | 0.00 % | 153 | 0.016 / 0.06 | 61 |
| notification-service | 183 | 0.00 % | 84 | 0.017 / 0.058 | 56 |
| question-bank-service | 378 | 0.00 % | 48 | 0.019 / 0.056 | 58 |
| result-service | 287 | 0.00 % | 67 | 0.024 / 0.05 | 61 |
| proctoring-service | 491 | 0.00 % | 73 | 0.03 / 0.049 | 60 |
| auto-grading-service | 183 | 0.00 % | 84 | 0.019 / 0.043 | 61 |
| manual-grading-service | 182 | 0.00 % | 68 | 0.02 / 0.042 | 57 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.0 | 10 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 24 % / 59 % | 88 % |
| 172.20.0.3:9100 | 24 % / 63 % | 89 % |
| 172.20.0.4:9100 | 24 % / 64 % | 89 % |
