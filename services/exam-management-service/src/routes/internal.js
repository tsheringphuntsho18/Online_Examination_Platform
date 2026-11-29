import express from 'express';
import { validate, schemas, conflict, withSpan } from '@exam/common';
import { toExam } from '../lib/exams.js';

export function internalRoutes({ store }) {
  const router = express.Router();
  const idParam = validate({ params: schemas.idParam() });

  router.get('/exams/:id', idParam, async (req, res) => {
    res.json({ exam: toExam(await store.load(req.valid.params.id)) });
  });

  // Student paper: ordered questions WITHOUT correct answers. Only for published exams.
  router.get('/exams/:id/paper', idParam, async (req, res) => {
    const exam = await store.load(req.valid.params.id);
    if (exam.status !== 'published') throw conflict('Exam is not published', undefined, 'EXAM_NOT_PUBLISHED');
    const questions = await withSpan('exam.build_paper', { 'exam.id': exam.id }, () => store.questionsFor(exam.id, false));
    res.json({ exam: toExam(exam), questions });
  });

  // Answer key for grading: questions WITH answers + marks + pass mark + teacher.
  router.get('/exams/:id/answer-key', idParam, async (req, res) => {
    const exam = await store.load(req.valid.params.id);
    const questions = await store.questionsFor(exam.id, true);
    res.json({ exam: toExam(exam), questions });
  });

  return router;
}
