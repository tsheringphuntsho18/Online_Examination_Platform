# Capacity figures — 250 VUs

k6: 12440 requests (20.7/s), failed 0 %, submits ok 250 / failed 0, thresholds PASS

| request | p95 (ms) |
|---|---|
| login | 1144 |
| list_exams | 694 |
| start | 704 |
| questions | 619 |
| autosave | 161 |
| proctor | 122 |
| submit | 209 |
| poll | 75 |
| result | 93 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 250 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| exam-session-service | 2 | 3 | 105 s | 555 s | 450 s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 1 | - s | - s | - s |

grading.queue peak backlog: 0

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 585 | 0.00 % | 884 | 0.13 / 1.022 | 199 |
| api-gateway | 12886 | 0.00 % | 862 | 0.292 / 0.636 | 191 |
| exam-session-service | 1483 | 0.00 % | 525 | 0.099 / 0.405 | 202 |
| answer-submission-service | 11307 | 0.00 % | 114 | 0.238 / 0.395 | 138 |
| scheduling-service | 606 | 0.00 % | 249 | 0.039 / 0.233 | 69 |
| exam-management-service | 661 | 0.00 % | 215 | 0.039 / 0.151 | 65 |
| course-service | 677 | 0.00 % | 175 | 0.027 / 0.142 | 64 |
| auto-grading-service | 184 | 0.00 % | 34 | 0.03 / 0.116 | 66 |
| user-service | 440 | 0.00 % | 130 | 0.021 / 0.091 | 60 |
| analytics-audit-service | 184 | 0.00 % | 42 | 0.026 / 0.084 | 61 |
| question-bank-service | 695 | 0.00 % | 145 | 0.027 / 0.077 | 61 |
| result-service | 440 | 0.00 % | 300 | 0.029 / 0.074 | 61 |
| proctoring-service | 951 | 0.00 % | 210 | 0.045 / 0.072 | 64 |
| notification-service | 184 | 0.00 % | 68 | 0.02 / 0.043 | 60 |
| manual-grading-service | 184 | 0.00 % | 68 | 0.022 / 0.041 | 59 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.0 | 10 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 35 % / 60 % | 91 % |
| 172.20.0.3:9100 | 35 % / 60 % | 92 % |
| 172.20.0.4:9100 | 35 % / 60 % | 92 % |
