# Capacity figures — 500 VUs

k6: 20804 requests (34.7/s), failed 1.78 %, submits ok 449 / failed 0, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 9837 |
| list_exams | 8141 |
| start | 6803 |
| questions | 6873 |
| autosave | 4767 |
| proctor | 2710 |
| submit | 4185 |
| poll | 2596 |
| result | 1525 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 500 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| exam-session-service | 2 | 5 | 60 s | 615 s | 555 s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 2 | 510 s | - s | - s |

grading.queue peak backlog: 37

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 833 | 0.24 % | 4825 | 0.215 / 1.79 | 133 |
| exam-session-service | 2569 | 0.00 % | 4152 | 0.241 / 0.937 | 290 |
| api-gateway | 21069 | 0.01 % | 7921 | 0.553 / 0.793 | 145 |
| answer-submission-service | 18087 | 0.02 % | 3525 | 0.458 / 0.704 | 148 |
| auto-grading-service | 211 | 0.00 % | 338 | 0.074 / 0.468 | 127 |
| scheduling-service | 1026 | 0.10 % | 1538 | 0.056 / 0.323 | 72 |
| exam-management-service | 1072 | 0.00 % | 1775 | 0.068 / 0.234 | 67 |
| course-service | 1126 | 0.00 % | 442 | 0.037 / 0.185 | 66 |
| result-service | 644 | 0.00 % | 300 | 0.049 / 0.161 | 62 |
| proctoring-service | 1522 | 0.07 % | 1525 | 0.081 / 0.152 | 67 |
| user-service | 693 | 0.00 % | 406 | 0.031 / 0.145 | 62 |
| question-bank-service | 1035 | 0.00 % | 463 | 0.043 / 0.136 | 62 |
| analytics-audit-service | 184 | 0.00 % | 337 | 0.039 / 0.1 | 61 |
| notification-service | 184 | 0.00 % | 338 | 0.031 / 0.076 | 61 |
| manual-grading-service | 184 | 0.00 % | 1525 | 0.032 / 0.069 | 65 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.001 | 11 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 76 % / 93 % | 93 % |
| 172.20.0.3:9100 | 76 % / 93 % | 93 % |
| 172.20.0.4:9100 | 75 % / 93 % | 93 % |
