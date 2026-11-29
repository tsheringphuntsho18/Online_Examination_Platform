// Public routes: /api/sessions/*
import { randomUUID } from 'node:crypto';
import express from 'express';
import { z, validate, schemas, requireRole, notFound, forbidden, AppError, UpstreamError, withSpan } from '@exam/common';
import { view } from '../lib/attempts.js';

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function sessionRoutes({ store, scheduling, exams, submissions, audit, metrics, logger }) {
  const router = express.Router();
  const started = metrics.counter({ name: 'exam_sessions_started_total', help: 'Exam attempts started' });
  const resumed = metrics.counter({ name: 'exam_sessions_resumed_total', help: 'Start requests that resumed an existing attempt' });
  const rejected = metrics.counter({
    name: 'exam_session_start_rejected_total',
    help: 'Rejected start requests',
    labelNames: ['reason'],
  });

  const reject = (status, code, message) => {
    rejected.inc({ reason: code.toLowerCase() });
    return new AppError(status, code, message);
  };

  const canView = (req, attempt) =>
    req.user.role === 'admin' || req.user.role === 'teacher' || attempt.studentId === req.user.id;

  // Start OR resume: idempotent per student + window.
  router.post('/', requireRole('student'), validate({ body: z.object({ scheduleId: z.uuid() }) }), async (req, res) => {
    const studentId = req.user.id;
    const { scheduleId } = req.valid.body;

    const existing = await store.findForStudent(studentId, scheduleId);
    if (existing) {
      if (existing.status === 'submitted') throw reject(409, 'ATTEMPT_SUBMITTED', 'You have already submitted this exam');
      resumed.inc();
      return res.json({ resumed: true, ...view(existing) });
    }

    if (!(await store.acquireStartLock(studentId, scheduleId))) {
      throw reject(409, 'START_IN_PROGRESS', 'Your exam is already being started, retry in a moment');
    }
    try {
      const attempt = await withSpan('session.start', { 'schedule.id': scheduleId }, async (span) => {
        let elig;
        try {
          elig = await scheduling.get(`/internal/schedules/${scheduleId}/eligibility`, { query: { studentId } });
        } catch (err) {
          if (err instanceof UpstreamError && err.status === 404) throw notFound('Exam window not found');
          throw err;
        }
        if (!elig.eligible) {
          const msg = { NOT_OPEN_YET: 'This exam has not opened yet', WINDOW_CLOSED: 'This exam window has closed', NOT_ENROLLED: 'You are not enrolled in this course' };
          throw reject(403, elig.reason, msg[elig.reason] || 'Not eligible');
        }
        const schedule = elig.schedule;
        const paper = await exams.get(`/internal/exams/${schedule.examId}/paper`);
        const now = Date.now();
        const deadline = Math.min(now + paper.exam.durationMinutes * 60_000, Date.parse(schedule.endAt));
        const questions = paper.exam.rules?.shuffleQuestions ? shuffle(paper.questions) : paper.questions;
        const a = {
          id: randomUUID(),
          examId: paper.exam.id,
          scheduleId,
          courseId: paper.exam.courseId,
          teacherId: paper.exam.createdBy,
          studentId,
          title: paper.exam.title,
          durationMinutes: paper.exam.durationMinutes,
          totalMarks: paper.exam.totalMarks,
          startedAt: new Date(now).toISOString(),
          deadline: new Date(deadline).toISOString(),
          status: 'active',
          questions: questions.map((q, i) => ({ id: q.id, type: q.type, text: q.text, options: q.options, marks: q.marks, number: i + 1 })),
        };
        span.setAttribute('exam.attempt_id', a.id);
        // Answer Submission must know the attempt (and its deadline) before the first autosave.
        await submissions.post(
          '/internal/submissions',
          {
            attemptId: a.id,
            examId: a.examId,
            scheduleId,
            studentId,
            questionIds: a.questions.map((q) => q.id),
            deadline: a.deadline,
          },
          { idempotent: true },
        );
        await store.create(a);
        return a;
      });
      started.inc();
      audit('start', 'attempt', attempt.id, { examId: attempt.examId, scheduleId });
      logger.info({ attempt_id: attempt.id, exam_id: attempt.examId, deadline: attempt.deadline }, 'attempt started');
      res.status(201).json({ resumed: false, ...view(attempt) });
    } finally {
      await store.releaseStartLock(studentId, scheduleId);
    }
  });

  router.get('/by-schedule/:scheduleId', requireRole('student'), validate({ params: schemas.idParam('scheduleId') }), async (req, res) => {
    const attempt = await store.findForStudent(req.user.id, req.valid.params.scheduleId);
    if (!attempt) throw notFound('No attempt for this window');
    res.json(view(attempt));
  });

  router.get('/:attemptId', validate({ params: schemas.idParam('attemptId') }), async (req, res) => {
    const attempt = await store.get(req.valid.params.attemptId);
    if (!attempt) throw notFound('Attempt not found');
    if (!req.user || !canView(req, attempt)) throw forbidden('Not your attempt');
    res.json(view(attempt));
  });

  return router;
}

