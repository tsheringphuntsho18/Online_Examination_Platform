# Capacity figures — 500 VUs

k6: 18624 requests (31.0/s), failed 4.83 %, submits ok 431 / failed 4, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 17356 |
| list_exams | 15446 |
| start | 16802 |
| questions | 13374 |
| autosave | 8396 |
| proctor | 5254 |
| submit | 6087 |
| poll | 3997 |
| result | 1633 |

Test: 10.1 min. Times are seconds after the k6 start (load ramps 0 → 500 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| exam-session-service | 2 | 4 | 105 s | - s | - s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 3 | 525 s | - s | - s |

grading.queue peak backlog: 43

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| auth-service | 845 | 1.69 % | 6044 | 0.236 / 1.696 | 131 |
| api-gateway | 18854 | 2.09 % | 9819 | 0.682 / 1.047 | 155 |
| answer-submission-service | 15627 | 2.55 % | 4426 | 0.583 / 0.862 | 144 |
| auto-grading-service | 216 | 0.00 % | 675 | 0.121 / 0.788 | 214 |
| exam-session-service | 2312 | 0.00 % | 9287 | 0.235 / 0.723 | 244 |
| scheduling-service | 1088 | 0.00 % | 4149 | 0.069 / 0.292 | 70 |
| exam-management-service | 1020 | 0.00 % | 2496 | 0.076 / 0.226 | 68 |
| course-service | 1048 | 0.00 % | 1196 | 0.043 / 0.197 | 67 |
| proctoring-service | 1483 | 0.00 % | 2200 | 0.103 / 0.19 | 67 |
| user-service | 648 | 0.00 % | 573 | 0.037 / 0.155 | 61 |
| result-service | 633 | 0.00 % | 1525 | 0.052 / 0.134 | 62 |
| question-bank-service | 1059 | 0.00 % | 678 | 0.046 / 0.106 | 62 |
| analytics-audit-service | 182 | 0.00 % | 337 | 0.046 / 0.104 | 61 |
| manual-grading-service | 182 | 0.00 % | 825 | 0.04 / 0.07 | 62 |
| notification-service | 181 | 0.00 % | 837 | 0.037 / 0.07 | 60 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.001 | 11 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 89 % / 98 % | 92 % |
| 172.20.0.3:9100 | 89 % / 98 % | 93 % |
| 172.20.0.4:9100 | 90 % / 98 % | 93 % |
