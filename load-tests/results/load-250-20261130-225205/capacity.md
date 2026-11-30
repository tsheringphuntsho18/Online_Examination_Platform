# Capacity figures — 250 VUs

k6: 6122 requests (10.2/s), failed 2.12 %, submits ok 120 / failed 0, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 1982 |
| list_exams | 210 |
| start | 697 |
| questions | 194 |
| autosave | 44 |
| proctor | 65 |
| submit | 111 |
| poll | 57 |
| result | 40 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 250 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| exam-session-service | 2 | 3 | 960 s | - s | - s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 1 | - s | - s | - s |

grading.queue peak backlog: 0

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 487 | 0.00 % | 2338 | 0.068 / 0.618 | 123 |
| api-gateway | 6541 | 0.00 % | 1817 | 0.114 / 0.288 | 128 |
| exam-session-service | 832 | 0.00 % | 531 | 0.042 / 0.266 | 132 |
| answer-submission-service | 5692 | 0.00 % | 96 | 0.113 / 0.172 | 135 |
| scheduling-service | 382 | 0.00 % | 237 | 0.026 / 0.148 | 63 |
| exam-management-service | 414 | 0.00 % | 250 | 0.023 / 0.118 | 63 |
| course-service | 426 | 0.00 % | 74 | 0.018 / 0.099 | 65 |
| analytics-audit-service | 182 | 0.00 % | 152 | 0.018 / 0.08 | 58 |
| user-service | 264 | 0.00 % | 89 | 0.016 / 0.074 | 58 |
| question-bank-service | 399 | 0.00 % | 56 | 0.017 / 0.062 | 59 |
| proctoring-service | 548 | 0.00 % | 300 | 0.029 / 0.054 | 61 |
| auto-grading-service | 183 | 0.00 % | 20 | 0.018 / 0.043 | 62 |
| result-service | 304 | 0.00 % | 137 | 0.021 / 0.04 | 61 |
| manual-grading-service | 182 | 0.00 % | 152 | 0.018 / 0.025 | 58 |
| notification-service | 182 | 0.00 % | 22 | 0.014 / 0.024 | 58 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.0 | 10 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 22 % / 42 % | 90 % |
| 172.20.0.3:9100 | 22 % / 42 % | 89 % |
| 172.20.0.4:9100 | 22 % / 42 % | 90 % |
