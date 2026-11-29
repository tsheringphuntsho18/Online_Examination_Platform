# Event Catalogue

Broker: RabbitMQ, one durable **topic** exchange `exam.events`.
Every message is persistent JSON, published with publisher confirms, using this envelope:

```json
{ "eventId": "string", "type": "<routing key>", "occurredAt": "ISO-8601", "source": "<service>", "data": { } }
```

`eventId` is a random UUID by default. Events that can be re-sent use a **stable** id so consumers dedupe them:
`submission-finalized-<attemptId>`, `manual-required-<attemptId>`, `grading-completed-auto-<attemptId>`.

AMQP headers carry the W3C `traceparent`/`tracestate` (injected on publish, extracted on consume) and `x-request-id`.

**No lost events.** Events caused by a request are written to a **transactional outbox** in the same DB transaction as the state change
(`exam.scheduled`, `proctoring.flagged`, `result.published`, manual `grading.completed`), and `submission.finalized` uses Answer Submission's
own outbox. A relay publishes them with the stored trace context. Events published by consumers are retried with the message.
Delivery is at-least-once, so every consumer is idempotent.

**Queues.** Each queue is durable, uses manual ack, and has two companions:
`<queue>.retry` (per-message TTL = `AMQP_RETRY_DELAY_MS` × attempt, then dead-letters back to the queue) and `<queue>.dlq`.
A handler that fails is retried up to `AMQP_MAX_RETRIES` times, then parked in the DLQ.
All consumers are idempotent: they key on `eventId` and/or `attemptId` with unique constraints.

| Routing key | Publisher | Consumer queue(s) | `data` |
|---|---|---|---|
| `submission.finalized` | answer-submission | `grading.queue` (auto-grading), `analytics.events` | `{attemptId, examId, scheduleId, studentId, reason, submittedAt, answers:[{questionId, answer}]}` |
| `grading.manual_required` | auto-grading | `manual-grading.requests`, `notification.events` | `{attemptId, examId, examTitle, courseId, teacherId, studentId, items:[{questionId, text, modelAnswer, answer, maxMarks}]}` |
| `grading.completed` | auto-grading (`source:"auto"`, with `passMarkPercent, maxScore, manualRequired`), manual-grading (`source:"manual"`, sent when every short answer of the attempt is graded, and again on regrade) | `result.grading` | `{attemptId, examId, examTitle, courseId, teacherId, studentId, source, items:[{questionId, score, maxMarks, feedback?}]}` |
| `result.compiled` | result | `notification.events`, `analytics.events` | `{attemptId, examId, examTitle, courseId, teacherId, studentId, totalScore, maxScore, passed, items:[{questionId, score, maxMarks, source}]}`. Fired when an attempt is fully graded (added so one submission trace reaches Notification) |
| `result.published` | result | `notification.events`, `analytics.events` | `{examId, examTitle, teacherId, results:[{attemptId, studentId, totalScore, maxScore, passed}]}` |
| `exam.scheduled` | scheduling | `notification.events` | `{scheduleId, examId, examTitle, courseId, startAt, endAt, durationMinutes, studentIds}` |
| `proctoring.flagged` | proctoring | `notification.events`, `analytics.events` | `{attemptId, examId, studentId, teacherId, flagCount, lastType}` |
| `audit.<service>` | all services (`audit()` helper) | `analytics.events` (binding `audit.#`) | `{action, entity, entityId, actorId, actorRole, metadata, requestId, traceId}` |

## Queues (`packages/common/src/topology.js`)

| Queue | Service | Bindings |
|---|---|---|
| `grading.queue` | auto-grading (prefetch `GRADING_PREFETCH`=5) | `submission.finalized` |
| `manual-grading.requests` | manual-grading | `grading.manual_required` |
| `result.grading` | result | `grading.completed` |
| `notification.events` | notification | `exam.scheduled`, `grading.manual_required`, `result.compiled`, `result.published`, `proctoring.flagged` |
| `analytics.events` | analytics-audit | `audit.#`, `submission.finalized`, `result.compiled`, `result.published`, `proctoring.flagged` |

Each has `<queue>.retry` and `<queue>.dlq`. Inspect them in the RabbitMQ UI (http://localhost:15672).

**Trace of one submission:** gateway → answer-submission → (`submission.finalized`) → auto-grading → (`grading.manual_required`) → notification,
and (`grading.completed`) → result → (`result.compiled`, when no manual part is pending) → notification. All of it is one trace in Jaeger.

**Autoscaling input (Phase 2):** `grading.queue` is a stable name. Its depth is exported by the `rabbitmq_prometheus` plugin on port 15692:
per-queue values are on `/metrics/detailed?family=queue_coarse_metrics` as
`rabbitmq_detailed_queue_messages_ready{queue="grading.queue"}` (plain `/metrics` is aggregated by default).
The topology lives in `packages/common/src/topology.js` and **every** service declares all of it on connect, so events published
before a consumer has ever started are queued, not dropped. A new queue must be added there first.
