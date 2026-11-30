# Capacity figures — 100 VUs

k6: 4991 requests (8.3/s), failed 0 %, submits ok 100 / failed 0, thresholds PASS

| request | p95 (ms) |
|---|---|
| login | 805 |
| list_exams | 295 |
| start | 823 |
| questions | 221 |
| autosave | 148 |
| proctor | 151 |
| submit | 171 |
| poll | 58 |
| result | 55 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 100 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| api-gateway | 2 | 2 | - s | - s | - s |
| exam-session-service | 2 | 2 | - s | - s | - s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 1 | - s | - s | - s |

grading.queue peak backlog: 0

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 469 | 0.00 % | 918 | 0.093 / 0.612 | 122 |
| api-gateway | 5399 | 0.00 % | 951 | 0.191 / 0.348 | 128 |
| answer-submission-service | 4706 | 0.00 % | 203 | 0.185 / 0.339 | 132 |
| exam-session-service | 750 | 0.00 % | 930 | 0.067 / 0.269 | 122 |
| scheduling-service | 371 | 0.00 % | 225 | 0.04 / 0.165 | 64 |
| course-service | 373 | 0.00 % | 115 | 0.026 / 0.118 | 59 |
| exam-management-service | 379 | 0.00 % | 417 | 0.033 / 0.113 | 61 |
| proctoring-service | 490 | 0.00 % | 224 | 0.047 / 0.075 | 60 |
| question-bank-service | 367 | 0.00 % | 68 | 0.025 / 0.069 | 59 |
| user-service | 271 | 0.00 % | 91 | 0.022 / 0.068 | 56 |
| analytics-audit-service | 183 | 0.00 % | 152 | 0.027 / 0.065 | 56 |
| auto-grading-service | 184 | 0.00 % | 337 | 0.026 / 0.061 | 58 |
| result-service | 284 | 0.00 % | 145 | 0.033 / 0.058 | 57 |
| manual-grading-service | 183 | 0.00 % | 153 | 0.03 / 0.052 | 58 |
| notification-service | 184 | 0.00 % | 152 | 0.021 / 0.041 | 81 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.0 | 10 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 34 % / 57 % | 90 % |
| 172.20.0.3:9100 | 34 % / 60 % | 90 % |
| 172.20.0.4:9100 | 34 % / 61 % | 90 % |
