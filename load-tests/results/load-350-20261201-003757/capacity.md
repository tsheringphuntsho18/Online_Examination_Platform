# Capacity figures — 350 VUs

k6: 9071 requests (15.1/s), failed 44.77 %, submits ok 200 / failed 11, thresholds FAIL

| request | p95 (ms) |
|---|---|
| login | 22782 |
| list_exams | 24486 |
| start | 26895 |
| questions | 18765 |
| autosave | 12786 |
| proctor | 12895 |
| submit | 5594 |
| poll | 2542 |
| result | 2237 |

Test: 10.2 min. Times are seconds after the k6 start (load ramps 0 → 350 VUs in the first 60 s).

| HPA | min | max reached | first scale-up at | back to min at | above min for |
|---|---|---|---|---|---|
| exam-session-service | 2 | 3 | 150 s | 600 s | 450 s |
| answer-submission-service | 2 | 2 | - s | - s | - s |
| auto-grading-service | 1 | 1 | - s | - s | - s |

grading.queue peak backlog: 1

| service | requests | 5xx rate | p95 peak (ms) | CPU avg / peak (cores) | memory peak (MiB) |
|---|---|---|---|---|---|
| api-gateway | 4869 | 1.79 % | 10000 | 0.387 / 0.812 | 145 |
| auth-service | 669 | 2.75 % | 9518 | 0.066 / 0.438 | 135 |
| answer-submission-service | 4231 | 0.27 % | 3082 | 0.186 / 0.435 | 139 |
| exam-session-service | 1236 | 0.00 % | 10000 | 0.11 / 0.229 | 182 |
| auto-grading-service | 183 | 0.00 % | 675 | 0.052 / 0.116 | 67 |
| scheduling-service | 765 | 0.13 % | 4375 | 0.036 / 0.103 | 69 |
| result-service | 388 | 0.27 % | 1600 | 0.043 / 0.102 | 62 |
| proctoring-service | 443 | 0.00 % | 7875 | 0.051 / 0.095 | 66 |
| exam-management-service | 672 | 0.00 % | 3839 | 0.048 / 0.093 | 67 |
| course-service | 727 | 0.00 % | 977 | 0.023 / 0.064 | 65 |
| question-bank-service | 738 | 0.00 % | 1112 | 0.028 / 0.059 | 64 |
| analytics-audit-service | 181 | 0.00 % | 1600 | 0.028 / 0.05 | 62 |
| manual-grading-service | 183 | 1.70 % | 2175 | 0.034 / 0.048 | 61 |
| user-service | 484 | 0.21 % | 1094 | 0.023 / 0.048 | 62 |
| notification-service | 182 | 0.00 % | 1525 | 0.024 / 0.036 | 63 |
| frontend | 0 | 0.00 % | 0 | 0.0 / 0.004 | 11 |

| node | CPU avg / peak | memory peak |
|---|---|---|
| 172.20.0.2:9100 | 84 % / 99 % | 93 % |
| 172.20.0.3:9100 | 84 % / 99 % | 93 % |
| 172.20.0.4:9100 | 85 % / 99 % | 93 % |
