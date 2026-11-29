// The whole RabbitMQ topology in one place. Every service declares ALL of it on connect (idempotent),
// so an event published before its consumer has ever started is queued instead of being dropped by
// the exchange. Queue names are a contract: `grading.queue` drives Phase 2 autoscaling.
export const QUEUES = {
  'grading.queue': ['submission.finalized'],
  'manual-grading.requests': ['grading.manual_required'],
  'result.grading': ['grading.completed'],
  'notification.events': ['exam.scheduled', 'grading.manual_required', 'result.compiled', 'result.published', 'proctoring.flagged'],
  'analytics.events': ['audit.#', 'submission.finalized', 'result.compiled', 'result.published', 'proctoring.flagged'],
};
