# Capacity figures — 350 VUs

k6: 14933 requests (24.9/s), failed 4.43 %, submits ok 344 / failed 0, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 10560 |
| list_exams | 5232 |
| start | 8016 |
| questions | 5053 |
| autosave | 9877 |
| proctor | 4054 |
| submit | 3380 |
| poll | 2384 |
| result | 590 |

Test: 10.3 min. Times are seconds after the k6 start (load ramps 0 → 350 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| exam-session-service | 2 | 4 | 105 s | 600 s | 495 s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 1 | - s | - s | - s |

grading.queue peak backlog: 4

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 691 | 0.00 % | 4114 | 0.18 / 1.309 | 130 |
| api-gateway | 14622 | 0.03 % | 10000 | 0.563 / 0.855 | 149 |
| exam-session-service | 2028 | 0.00 % | 4402 | 0.199 / 0.688 | 244 |
| answer-submission-service | 12579 | 0.17 % | 3345 | 0.429 / 0.64 | 139 |
| scheduling-service | 803 | 0.13 % | 1651 | 0.059 / 0.302 | 69 |
| exam-management-service | 862 | 0.00 % | 1802 | 0.06 / 0.207 | 68 |
| course-service | 892 | 0.00 % | 380 | 0.036 / 0.157 | 67 |
| auto-grading-service | 185 | 0.00 % | 419 | 0.041 / 0.139 | 67 |
| proctoring-service | 1074 | 0.00 % | 956 | 0.072 / 0.134 | 67 |
| question-bank-service | 876 | 0.00 % | 675 | 0.041 / 0.13 | 64 |
| analytics-audit-service | 185 | 0.00 % | 338 | 0.041 / 0.124 | 59 |
| result-service | 539 | 0.19 % | 1975 | 0.044 / 0.118 | 63 |
| user-service | 536 | 0.00 % | 229 | 0.027 / 0.103 | 63 |
| manual-grading-service | 185 | 0.00 % | 675 | 0.032 / 0.055 | 67 |
| notification-service | 185 | 0.00 % | 218 | 0.027 / 0.044 | 62 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.001 | 11 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 77 % / 94 % | 93 % |
| 172.20.0.3:9100 | 77 % / 94 % | 93 % |
| 172.20.0.4:9100 | 77 % / 93 % | 92 % |
