// Public routes: /api/analytics/*
import express from 'express';
import { z, validate, schemas, requireRole } from '@exam/common';

const round = (n, d = 1) => (n === null || n === undefined ? null : Math.round(Number(n) * 10 ** d) / 10 ** d);

export function analyticsRoutes({ db }) {
  const router = express.Router();

  router.get('/overview', requireRole('admin'), async (_req, res) => {
    const { rows } = await db.query(`SELECT
      (SELECT count(*)::int FROM audit_log) AS audit_events,
      (SELECT count(*)::int FROM audit_log WHERE occurred_at > now() - interval '24 hours') AS audit_events_24h,
      (SELECT count(*)::int FROM submission_facts) AS submissions,
      (SELECT count(*)::int FROM result_facts) AS graded_results,
      (SELECT count(*)::int FROM result_facts WHERE published_at IS NOT NULL) AS published_results,
      (SELECT count(*)::int FROM flag_facts) AS flagged_attempts,
      (SELECT count(DISTINCT exam_id)::int FROM submission_facts) AS exams_taken`);
    const byService = await db.query(
      `SELECT service, count(*)::int AS n FROM audit_log GROUP BY service ORDER BY n DESC`,
    );
    const o = rows[0];
    res.json({
      overview: {
        auditEvents: o.audit_events,
        auditEvents24h: o.audit_events_24h,
        submissions: o.submissions,
        gradedResults: o.graded_results,
        publishedResults: o.published_results,
        flaggedAttempts: o.flagged_attempts,
        examsTaken: o.exams_taken,
        auditByService: byService.rows,
      },
    });
  });

  // Per-exam summary (teacher: own exams; admin: all).
  router.get('/exams', requireRole('teacher'), async (req, res) => {
    const params = [];
    let filter = '';
    if (req.user.role !== 'admin') {
      params.push(req.user.id);
      filter = 'WHERE teacher_id = $1';
    }
    const { rows } = await db.query(
      `SELECT exam_id, max(exam_title) AS exam_title, count(*)::int AS graded,
              avg(score * 100 / NULLIF(max_score, 0)) AS avg_pct,
              avg(CASE WHEN passed THEN 1 ELSE 0 END) * 100 AS pass_rate
       FROM result_facts ${filter} GROUP BY exam_id ORDER BY max(graded_at) DESC`,
      params,
    );
    res.json({
      exams: rows.map((r) => ({
        examId: r.exam_id,
        examTitle: r.exam_title,
        graded: r.graded,
        avgPercent: round(r.avg_pct),
        passRate: round(r.pass_rate),
      })),
    });
  });

  router.get('/exams/:examId/stats', requireRole('teacher'), validate({ params: schemas.idParam('examId') }), async (req, res) => {
    const { examId } = req.valid.params;
    const params = [examId];
    let owner = '';
    if (req.user.role !== 'admin') {
      params.push(req.user.id);
      owner = ' AND teacher_id = $2';
    }
    const [sub, agg, qs, fl] = await Promise.all([
      db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE reason = 'deadline')::int AS auto FROM submission_facts WHERE exam_id = $1`, [examId]),
      db.query(
        `SELECT count(*)::int AS graded, max(exam_title) AS exam_title, avg(score) AS avg, min(score) AS min, max(score) AS max,
                max(max_score) AS max_score, avg(CASE WHEN passed THEN 1 ELSE 0 END) * 100 AS pass_rate
         FROM result_facts WHERE exam_id = $1${owner}`,
        params,
      ),
      db.query(
        `SELECT question_id, count(*)::int AS answers, avg(score / NULLIF(max_marks, 0)) AS avg_ratio
         FROM question_facts WHERE exam_id = $1 GROUP BY question_id ORDER BY avg_ratio`,
        [examId],
      ),
      db.query(`SELECT count(*)::int AS n FROM flag_facts WHERE exam_id = $1`, [examId]),
    ]);
    const a = agg.rows[0];
    res.json({
      stats: {
        examId,
        examTitle: a.exam_title,
        submissions: sub.rows[0].n,
        autoSubmitted: sub.rows[0].auto,
        graded: a.graded,
        maxScore: a.max_score,
        avg: round(a.avg, 2),
        min: a.min,
        max: a.max,
        passRate: round(a.pass_rate),
        flaggedAttempts: fl.rows[0].n,
        // difficulty = share of marks students did NOT get (1 = nobody scored, 0 = everybody full marks)
        questions: qs.rows.map((q) => ({
          questionId: q.question_id,
          answers: q.answers,
          avgPercent: round(q.avg_ratio * 100),
          difficulty: round(1 - q.avg_ratio, 2),
        })),
      },
    });
  });

  router.get(
    '/audit',
    requireRole('admin'),
    validate({
      query: schemas.pagination.extend({
        service: z.string().max(60).optional(),
        actorId: z.uuid().optional(),
        action: z.string().max(60).optional(),
        entity: z.string().max(60).optional(),
        from: schemas.isoDate.optional(),
        to: schemas.isoDate.optional(),
      }),
    }),
    async (req, res) => {
      const { service, actorId, action, entity, from, to, limit, offset } = req.valid.query;
      const where = [];
      const params = [];
      const add = (sql, v) => {
        params.push(v);
        where.push(sql.replace('?', `$${params.length}`));
      };
      if (service) add('service = ?', service);
      if (actorId) add('actor_id = ?', actorId);
      if (action) add('action = ?', action);
      if (entity) add('entity = ?', entity);
      if (from) add('occurred_at >= ?', from);
      if (to) add('occurred_at <= ?', to);
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = await db.query(`SELECT count(*)::int AS n FROM audit_log ${clause}`, params);
      params.push(limit, offset);
      const { rows } = await db.query(
        `SELECT * FROM audit_log ${clause} ORDER BY occurred_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      res.json({
        entries: rows.map((r) => ({
          id: r.id,
          occurredAt: r.occurred_at,
          service: r.service,
          actorId: r.actor_id,
          actorRole: r.actor_role,
          action: r.action,
          entity: r.entity,
          entityId: r.entity_id,
          metadata: r.metadata,
          requestId: r.request_id,
          traceId: r.trace_id,
        })),
        total: total.rows[0].n,
        limit,
        offset,
      });
    },
  );

  return router;
}
