# Capacity figures — 500 VUs

k6: 13817 requests (23.0/s), failed 5.55 %, submits ok 349 / failed 5, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 25412 |
| list_exams | 22453 |
| start | 23211 |
| questions | 16935 |
| autosave | 13809 |
| proctor | 10324 |
| submit | 6957 |
| poll | 5541 |
| result | 2305 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 500 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| api-gateway | 2 | 2 | - s | - s | - s |
| exam-session-service | 2 | 4 | 90 s | 630 s | 540 s |
| answer-submission-service | 2 | 3 | 195 s | 630 s | 435 s |
| auto-grading-service | 1 | 2 | 510 s | 645 s | 135 s |

grading.queue peak backlog: 24

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 805 | 2.80 % | 10000 | 0.157 / 1.002 | 135 |
| api-gateway | 14143 | 4.29 % | 10000 | 0.225 / 0.473 | 180 |
| exam-session-service | 1846 | 0.11 % | 10000 | 0.139 / 0.432 | 233 |
| answer-submission-service | 11586 | 4.98 % | 4813 | 0.186 / 0.401 | 218 |
| auto-grading-service | 177 | 0.00 % | 412 | 0.12 / 0.324 | 127 |
| scheduling-service | 847 | 0.12 % | 6563 | 0.123 / 0.193 | 65 |
| exam-management-service | 851 | 0.12 % | 2344 | 0.06 / 0.099 | 66 |
| course-service | 902 | 0.00 % | 1104 | 0.062 / 0.092 | 65 |
| user-service | 525 | 0.00 % | 939 | 0.036 / 0.075 | 61 |
| analytics-audit-service | 159 | 0.00 % | 431 | 0.039 / 0.063 | 60 |
| question-bank-service | 869 | 0.00 % | 746 | 0.041 / 0.06 | 61 |
| manual-grading-service | 161 | 0.65 % | 1675 | 0.018 / 0.023 | 60 |
| result-service | 527 | 0.00 % | 1525 | 0.015 / 0.02 | 59 |
| proctoring-service | 1238 | 0.33 % | 3812 | 0.016 / 0.019 | 66 |
| notification-service | 157 | 0.65 % | 1525 | 0.011 / 0.013 | 56 |
| frontend | 0 | 0.00 % | 0 | 0.001 / 0.001 | 11 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 93 % / 99 % | 94 % |
| 172.20.0.3:9100 | 92 % / 99 % | 93 % |
| 172.20.0.4:9100 | 92 % / 99 % | 93 % |
