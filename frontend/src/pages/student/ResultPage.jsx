import { useParams } from 'react-router-dom';
import { Award, CheckCircle2, MessageSquare, MinusCircle, XCircle } from 'lucide-react';
import { get } from '../../api.js';
import { Badge, Card, Loading, PageHeader, ScoreRing, SkeletonCard, TypeBadge, fmtDate, useLoad } from '../../components/ui.jsx';

async function load(attemptId) {
  const { result } = await get(`/api/results/attempts/${attemptId}`);
  // Question texts come from the attempt (kept in the session store for a few days) and your answers
  // from the submission service; both are optional enrichments.
  const [session, submission] = await Promise.all([
    get(`/api/sessions/${attemptId}`).catch(() => null),
    get(`/api/submissions/${attemptId}`).catch(() => null),
  ]);
  return {
    result,
    questions: session?.questions ?? [],
    answers: Object.fromEntries((submission?.answers ?? []).map((a) => [a.questionId, a.answer])),
  };
}

function answerText(q, a) {
  if (a === undefined || a === null || a === '') return null;
  if (q?.type === 'mcq') return q.options.find((o) => o.id === a)?.text ?? a;
  if (q?.type === 'true_false') return a ? 'True' : 'False';
  return String(a);
}

function ScoreIcon({ score, max }) {
  if (score >= max) return <CheckCircle2 size={20} style={{ color: 'var(--success)' }} aria-label="Full marks" />;
  if (score > 0) return <MinusCircle size={20} style={{ color: 'var(--warning)' }} aria-label="Partial marks" />;
  return <XCircle size={20} style={{ color: 'var(--danger)' }} aria-label="No marks" />;
}

export default function ResultPage() {
  const { attemptId } = useParams();
  const state = useLoad(() => load(attemptId), [attemptId]);
  return (
    <Loading state={state} skeleton={<SkeletonCard lines={5} />}>
      {({ result: r, questions, answers }) => {
        const items = new Map(r.items.map((i) => [i.questionId, i]));
        const rows = questions.length ? questions.map((q) => ({ q, i: items.get(q.id) })) : r.items.map((i) => ({ q: null, i }));
        const full = r.items.filter((i) => i.score >= i.maxMarks).length;
        return (
          <>
            <PageHeader title={r.examTitle} crumbs={[['/student', 'Dashboard'], [null, 'Result']]} subtitle={`Published ${fmtDate(r.publishedAt)}`} />
            <Card bodyClass="card-body row" className="accent">
              <ScoreRing value={r.totalScore} max={r.maxScore} passed={r.passed} />
              <div className="stack tight grow" style={{ minWidth: 220 }}>
                <div className="row">
                  {r.passed ? (
                    <Badge tone="success" icon={Award}>
                      Passed
                    </Badge>
                  ) : (
                    <Badge tone="danger">Not passed</Badge>
                  )}
                  <span className="small subtle">Pass mark {r.passMarkPercent}%</span>
                </div>
                <h2 style={{ fontSize: '1.4rem' }}>
                  {r.totalScore} <span className="muted">/ {r.maxScore} marks</span>
                </h2>
                <p className="subtle small">
                  Full marks on {full} of {r.items.length} questions.
                  {r.items.some((i) => i.source === 'manual') && ' Written answers were graded by your teacher.'}
                </p>
              </div>
            </Card>

            <h2>Question breakdown</h2>
            <div className="stack">
              {rows.map(({ q, i }, n) => {
                const mine = answerText(q, answers[q?.id ?? i?.questionId]);
                return (
                  <Card key={q?.id ?? i.questionId} bodyClass="card-body stack tight">
                    <div className="row nowrap">
                      {i && <ScoreIcon score={i.score} max={i.maxMarks} />}
                      <span className="strong grow">Question {n + 1}</span>
                      {q && <TypeBadge type={q.type} />}
                      <span className="num strong">{i ? `${i.score} / ${i.maxMarks}` : '—'}</span>
                    </div>
                    {q && <p>{q.text}</p>}
                    <div className="answer-box small">
                      <span className="xs muted">Your answer</span>
                      <div>{mine ?? <em className="muted">No answer</em>}</div>
                    </div>
                    {i?.feedback && (
                      <div className="callout">
                        <MessageSquare aria-hidden />
                        <span>
                          <strong>Teacher feedback:</strong> {i.feedback}
                        </span>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          </>
        );
      }}
    </Loading>
  );
}
