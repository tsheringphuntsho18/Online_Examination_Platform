# Capacity figures — 500 VUs

k6: 10811 requests (18.0/s), failed 17.86 %, submits ok 231 / failed 34, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 23365 |
| list_exams | 25521 |
| start | 39729 |
| questions | 15703 |
| autosave | 8008 |
| proctor | 15376 |
| submit | 8939 |
| poll | 6840 |
| result | 1567 |

Test: 10.4 min. Times are seconds after the k6 start (load ramps 0 → 500 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| api-gateway | 2 | 2 | - s | - s | - s |
| exam-session-service | 2 | 3 | 105 s | 630 s | 525 s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 6 | 510 s | - s | - s |

grading.queue peak backlog: 158

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 836 | 7.43 % | 9480 | 0.178 / 1.439 | 132 |
| auto-grading-service | 158 | 0.00 % | 1525 | 0.188 / 0.861 | 183 |
| answer-submission-service | 8581 | 17.95 % | 8106 | 0.16 / 0.605 | 146 |
| api-gateway | 11195 | 17.31 % | 10000 | 0.228 / 0.515 | 153 |
| exam-session-service | 1392 | 2.26 % | 10000 | 0.151 / 0.437 | 174 |
| scheduling-service | 856 | 1.79 % | 8740 | 0.118 / 0.233 | 68 |
| course-service | 979 | 0.00 % | 806 | 0.1 / 0.207 | 64 |
| proctoring-service | 941 | 0.34 % | 10000 | 0.058 / 0.176 | 64 |
| exam-management-service | 729 | 0.14 % | 2372 | 0.074 / 0.147 | 69 |
| user-service | 626 | 0.00 % | 402 | 0.046 / 0.094 | 62 |
| question-bank-service | 691 | 0.00 % | 625 | 0.044 / 0.077 | 62 |
| analytics-audit-service | 186 | 0.00 % | 675 | 0.034 / 0.071 | 61 |
| manual-grading-service | 186 | 0.00 % | 700 | 0.022 / 0.031 | 60 |
| notification-service | 183 | 0.00 % | 675 | 0.016 / 0.023 | 61 |
| result-service | 451 | 0.00 % | 675 | 0.02 / 0.023 | 64 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.001 | 11 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 92 % / 99 % | 93 % |
| 172.20.0.3:9100 | 93 % / 99 % | 92 % |
| 172.20.0.4:9100 | 93 % / 99 % | 93 % |
