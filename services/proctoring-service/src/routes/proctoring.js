// Public routes: /api/proctoring/*
import express from 'express';
import { z, validate, schemas, requireRole, notFound, forbidden, conflict, UpstreamError } from '@exam/common';

export const EVENT_TYPES = ['tab_hidden', 'window_blur', 'copy', 'paste', 'context_menu', 'fullscreen_exit'];

const toFlag = (r, names = {}) => ({
  attemptId: r.attempt_id,
  examId: r.exam_id,
  examTitle: r.exam_title,
  studentId: r.student_id,
  studentName: names[r.student_id],
  flagCount: r.flag_count,
  flagged: r.flagged_event_sent,
  lastType: r.last_type,
  lastEventAt: r.last_event_at,
});

export function proctoringRoutes({ db, outbox, session, users, config, metrics }) {
  const router = express.Router();
  const events = metrics.counter({ name: 'proctoring_events_total', help: 'Browser events recorded', labelNames: ['type'] });
  const flags = metrics.counter({ name: 'proctoring_flags_total', help: 'Attempts that crossed the flag threshold' });

  /** Attempt metadata: cached in attempt_flags after the first event; otherwise asked from Exam Session. */
  async function attemptMeta(attemptId, studentId) {
    const { rows } = await db.query('SELECT * FROM attempt_flags WHERE attempt_id = $1', [attemptId]);
    if (rows[0]) {
      if (rows[0].student_id !== studentId) throw forbidden('Not your attempt');
      return rows[0];
    }
    let attempt;
    try {
      ({ attempt } = await session.get(`/internal/attempts/${attemptId}`));
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 404) throw notFound('Attempt not found');
      throw err;
    }
    if (attempt.studentId !== studentId) throw forbidden('Not your attempt');
    if (attempt.status !== 'active') throw conflict('Attempt is no longer active', undefined, 'ATTEMPT_NOT_ACTIVE');
    await db.query(
      `INSERT INTO attempt_flags (attempt_id, exam_id, exam_title, student_id, teacher_id)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (attempt_id) DO NOTHING`,
      [attempt.id, attempt.examId, attempt.title, attempt.studentId, attempt.teacherId],
    );
    return { attempt_id: attempt.id, exam_id: attempt.examId, student_id: attempt.studentId, teacher_id: attempt.teacherId };
  }

  router.post(
    '/events',
    requireRole('student'),
    validate({
      body: z.object({
        attemptId: z.uuid(),
        type: z.enum(EVENT_TYPES),
        occurredAt: z.iso.datetime({ offset: true }).optional(),
        details: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean()])).optional(),
      }),
    }),
    async (req, res) => {
      const { attemptId, type, occurredAt, details } = req.valid.body;
      const meta = await attemptMeta(attemptId, req.user.id);
      // Client clocks are untrusted: keep their timestamp only if it is within a minute of the server's.
      const at = occurredAt && Math.abs(Date.parse(occurredAt) - Date.now()) < 60_000 ? occurredAt : new Date().toISOString();
      const { flag, crossed } = await db.tx(async (c) => {
        await c.query(
          `INSERT INTO proctoring_events (attempt_id, exam_id, student_id, type, occurred_at, details)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [attemptId, meta.exam_id, meta.student_id, type, at, JSON.stringify(details ?? {})],
        );
        const { rows } = await c.query(
          `UPDATE attempt_flags SET flag_count = flag_count + 1, last_type = $2, last_event_at = $3
           WHERE attempt_id = $1 RETURNING *`,
          [attemptId, type, at],
        );
        let row = rows[0];
        // Exactly one proctoring.flagged per attempt: the row lock taken by the UPDATE above serializes this
        // check, and the event is written to the outbox in the same transaction (never lost, never doubled).
        const hit = row.flag_count >= config.PROCTORING_FLAG_THRESHOLD && !row.flagged_event_sent;
        if (hit) {
          ({ rows: [row] } = await c.query(
            'UPDATE attempt_flags SET flagged_event_sent = true WHERE attempt_id = $1 RETURNING *',
            [attemptId],
          ));
          await outbox.add(
            c,
            'proctoring.flagged',
            {
              attemptId,
              examId: row.exam_id,
              studentId: row.student_id,
              teacherId: row.teacher_id,
              flagCount: row.flag_count,
              lastType: type,
            },
            { eventId: `proctoring-flagged-${attemptId}` },
          );
        }
        return { flag: row, crossed: hit };
      });
      events.inc({ type });
      if (crossed) {
        flags.inc();
        outbox.kick();
      }
      res.status(201).json({ flagCount: flag.flag_count, flagged: flag.flagged_event_sent });
    },
  );

  router.get('/flags', requireRole('teacher'), validate({ query: z.object({ examId: z.uuid().optional() }) }), async (req, res) => {
    const where = ['flag_count > 0'];
    const params = [];
    if (req.user.role !== 'admin') {
      params.push(req.user.id);
      where.push(`teacher_id = $${params.length}`);
    }
    if (req.valid.query.examId) {
      params.push(req.valid.query.examId);
      where.push(`exam_id = $${params.length}`);
    }
    const { rows } = await db.query(
      `SELECT * FROM attempt_flags WHERE ${where.join(' AND ')} ORDER BY flag_count DESC, last_event_at DESC LIMIT 500`,
      params,
    );
    let names = {};
    if (rows.length) {
      try {
        const { users: list } = await users.post('/internal/users/batch', { ids: rows.map((r) => r.student_id) }, { idempotent: true });
        names = Object.fromEntries(list.map((u) => [u.id, u.fullName]));
      } catch {
        /* cosmetic */
      }
    }
    res.json({ flags: rows.map((r) => toFlag(r, names)), threshold: config.PROCTORING_FLAG_THRESHOLD });
  });

  router.get('/attempts/:attemptId/events', requireRole('teacher'), validate({ params: schemas.idParam('attemptId') }), async (req, res) => {
    const { rows } = await db.query('SELECT * FROM attempt_flags WHERE attempt_id = $1', [req.valid.params.attemptId]);
    if (!rows[0]) return res.json({ events: [] });
    if (req.user.role !== 'admin' && rows[0].teacher_id !== req.user.id) throw forbidden('Not your exam');
    const ev = await db.query('SELECT * FROM proctoring_events WHERE attempt_id = $1 ORDER BY occurred_at', [rows[0].attempt_id]);
    res.json({
      flag: toFlag(rows[0]),
      events: ev.rows.map((e) => ({ id: e.id, type: e.type, occurredAt: e.occurred_at, details: e.details })),
    });
  });

  return router;
}
