# Capacity figures — 350 VUs

k6: 15382 requests (25.6/s), failed 2.15 %, submits ok 349 / failed 1, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 1530 |
| list_exams | 925 |
| start | 1635 |
| questions | 444 |
| autosave | 5419 |
| proctor | 2860 |
| submit | 5248 |
| poll | 3567 |
| result | 1051 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 350 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| api-gateway | 2 | 2 | - s | - s | - s |
| exam-session-service | 2 | 4 | 90 s | 600 s | 510 s |
| answer-submission-service | 2 | 3 | 120 s | 615 s | 495 s |
| auto-grading-service | 1 | 2 | 540 s | 660 s | 120 s |

grading.queue peak backlog: 29

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 726 | 0.00 % | 2237 | 0.172 / 1.461 | 128 |
| answer-submission-service | 13695 | 2.65 % | 4789 | 0.481 / 0.857 | 213 |
| api-gateway | 15952 | 2.11 % | 7771 | 0.457 / 0.703 | 142 |
| exam-session-service | 1969 | 0.00 % | 1600 | 0.203 / 0.586 | 245 |
| auto-grading-service | 200 | 0.00 % | 675 | 0.078 / 0.356 | 123 |
| scheduling-service | 824 | 0.12 % | 1525 | 0.057 / 0.293 | 70 |
| exam-management-service | 862 | 0.00 % | 835 | 0.063 / 0.197 | 65 |
| course-service | 832 | 0.00 % | 270 | 0.036 / 0.183 | 65 |
| proctoring-service | 1258 | 0.00 % | 1975 | 0.088 / 0.158 | 66 |
| result-service | 542 | 0.19 % | 1525 | 0.054 / 0.154 | 60 |
| question-bank-service | 900 | 0.00 % | 338 | 0.042 / 0.136 | 61 |
| user-service | 491 | 0.00 % | 419 | 0.03 / 0.131 | 59 |
| analytics-audit-service | 184 | 0.00 % | 675 | 0.039 / 0.1 | 59 |
| notification-service | 184 | 0.56 % | 1525 | 0.036 / 0.071 | 63 |
| manual-grading-service | 184 | 0.00 % | 675 | 0.033 / 0.067 | 62 |
| frontend | 0 | 0.00 % | 0 | 0.001 / 0.001 | 11 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 85 % / 96 % | 93 % |
| 172.20.0.3:9100 | 84 % / 97 % | 94 % |
| 172.20.0.4:9100 | 84 % / 97 % | 93 % |
