import express from 'express';
import { z, validate, withSpan } from '@exam/common';
import { toSchedule, loadSchedule, stateOf } from '../lib/schedules.js';

export function internalRoutes({ db, courses, metrics }) {
  const router = express.Router();
  const checks = metrics.counter({
    name: 'eligibility_checks_total',
    help: 'Exam eligibility checks',
    labelNames: ['result'],
  });

  // Eligible = window open right now (server clock) AND student enrolled in the exam's course.
  router.get(
    '/schedules/:id/eligibility',
    validate({ params: z.object({ id: z.uuid() }), query: z.object({ studentId: z.uuid() }) }),
    async (req, res) => {
      const s = await loadSchedule(db, req.valid.params.id);
      const result = await withSpan('scheduling.eligibility', { 'schedule.id': s.id }, async () => {
        const state = stateOf(s);
        if (state === 'upcoming') return { eligible: false, reason: 'NOT_OPEN_YET' };
        if (state === 'closed') return { eligible: false, reason: 'WINDOW_CLOSED' };
        const { enrolled } = await courses.get(`/internal/courses/${s.course_id}/enrolments/${req.valid.query.studentId}`);
        return enrolled ? { eligible: true } : { eligible: false, reason: 'NOT_ENROLLED' };
      });
      checks.inc({ result: result.eligible ? 'eligible' : result.reason.toLowerCase() });
      res.json({ ...result, schedule: toSchedule(s), serverNow: new Date().toISOString() });
    },
  );

  return router;
}
