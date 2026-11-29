// Consumer for `notification.events`. Turns domain events into in-app notifications and "emails"
// (Phase 1: an email is a structured log line). Idempotent via UNIQUE(source_event_id, user_id).
const fmt = (iso) => new Date(iso).toUTCString().replace(' GMT', ' UTC');

/** routing key → (data) → { email, notes: [{ userId, title, body, data }] } */
const builders = {
  'exam.scheduled': (d) => ({
    email: true,
    notes: d.studentIds.map((userId) => ({
      userId,
      title: `Exam scheduled: ${d.examTitle}`,
      body: `Opens ${fmt(d.startAt)}, closes ${fmt(d.endAt)} (${d.durationMinutes} min).`,
      data: { scheduleId: d.scheduleId, examId: d.examId },
    })),
  }),
  'grading.manual_required': (d) => ({
    notes: [
      {
        userId: d.teacherId,
        title: `Answers to grade: ${d.examTitle}`,
        body: `${d.items.length} short answer(s) from a submission are waiting in your grading queue.`,
        data: { attemptId: d.attemptId, examId: d.examId },
      },
    ],
  }),
  'result.compiled': (d) => ({
    notes: [
      {
        userId: d.teacherId,
        title: `Result ready to publish: ${d.examTitle}`,
        body: `An attempt was fully graded (${d.totalScore}/${d.maxScore}).`,
        data: { attemptId: d.attemptId, examId: d.examId },
      },
    ],
  }),
  'result.published': (d) => ({
    email: true,
    notes: d.results.map((r) => ({
      userId: r.studentId,
      title: `Results published: ${d.examTitle}`,
      body: `You scored ${r.totalScore}/${r.maxScore} — ${r.passed ? 'passed' : 'not passed'}.`,
      data: { attemptId: r.attemptId, examId: d.examId },
    })),
  }),
  'proctoring.flagged': (d) => ({
    notes: [
      {
        userId: d.teacherId,
        title: 'Proctoring alert',
        body: `An attempt has ${d.flagCount} suspicious browser events (last: ${d.lastType}).`,
        data: { attemptId: d.attemptId, examId: d.examId, studentId: d.studentId },
      },
    ],
  }),
};

export function createNotificationHandler({ db, users, logger, metrics }) {
  const created = metrics.counter({ name: 'notifications_created_total', help: 'In-app notifications created', labelNames: ['type'] });
  const emails = metrics.counter({ name: 'emails_sent_total', help: 'Emails "sent" (logged)', labelNames: ['type'] });

  return async function handle(envelope, { routingKey }) {
    const build = builders[routingKey];
    if (!build) return;
    const { email, notes } = build(envelope.data);
    if (!notes.length) return;

    const { rows } = await db.query(
      `INSERT INTO notifications (user_id, type, title, body, data, source_event_id)
       SELECT u, $1, t, b, d, $2 FROM unnest($3::uuid[], $4::text[], $5::text[], $6::jsonb[]) AS x(u, t, b, d)
       ON CONFLICT (source_event_id, user_id) DO NOTHING RETURNING user_id, title`,
      [
        routingKey,
        envelope.eventId,
        notes.map((n) => n.userId),
        notes.map((n) => n.title),
        notes.map((n) => n.body),
        notes.map((n) => JSON.stringify(n.data)),
      ],
    );
    created.inc({ type: routingKey }, rows.length);

    if (email && rows.length) {
      let byId = {};
      try {
        const { users: list } = await users.post('/internal/users/batch', { ids: rows.map((r) => r.user_id) }, { idempotent: true });
        byId = Object.fromEntries(list.map((u) => [u.id, u.email]));
      } catch {
        /* log without addresses */
      }
      for (const r of rows) {
        logger.info({ email: { to: byId[r.user_id] ?? r.user_id, subject: r.title, type: routingKey } }, 'email sent (simulated)');
        emails.inc({ type: routingKey });
      }
    }
  };
}
