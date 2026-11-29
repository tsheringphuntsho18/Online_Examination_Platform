import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCheck, History, PenLine, Save } from 'lucide-react';
import { get, post } from '../../api.js';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBox,
  Field,
  Loading,
  PageHeader,
  Progress,
  SkeletonCard,
  Tabs,
  fmtRelative,
  plural,
  useAction,
  useLoad,
} from '../../components/ui.jsx';
import { useToast } from '../../components/feedback.jsx';

function GradePanel({ item, onSaved, position }) {
  const [score, setScore] = useState('');
  const [feedback, setFeedback] = useState('');
  const { busy, error, run } = useAction();
  const scoreRef = useRef(null);
  const max = Number(item.maxMarks);

  useEffect(() => {
    setScore('');
    setFeedback('');
    scoreRef.current?.focus();
  }, [item.id]);

  const save = () =>
    run(async () => {
      const r = await post(`/api/manual-grading/items/${item.id}/grade`, { score: Number(score), feedback: feedback || undefined });
      onSaved(r);
    });

  const valid = score !== '' && Number(score) >= 0 && Number(score) <= max;

  return (
    <Card
      bodyClass="card-body stack"
      title={item.examTitle}
      actions={<span className="xs muted">{position}</span>}
      footer={
        <div className="row between">
          <span className="xs muted">
            <kbd>Ctrl</kbd> + <kbd>Enter</kbd> to save
          </span>
          <Button variant="primary" icon={Save} loading={busy} disabled={!valid} onClick={save}>
            Save &amp; next
          </Button>
        </div>
      }
    >
      <div className="row nowrap">
        <Avatar name={item.studentName ?? '?'} />
        <div className="grow">
          <div className="strong small">{item.studentName ?? 'Student'}</div>
          <div className="xs muted">Submitted {fmtRelative(item.createdAt)}</div>
        </div>
        <Badge>{plural(max, 'mark')}</Badge>
      </div>
      <div>
        <div className="stat-label">Question</div>
        <p style={{ fontWeight: 550, marginTop: 2 }}>{item.questionText}</p>
      </div>
      <div className="grid-2">
        <div className="stack tight">
          <span className="stat-label">Student answer</span>
          <div className="answer-box">{item.answer ? String(item.answer) : <em className="muted">No answer given</em>}</div>
        </div>
        <div className="stack tight">
          <span className="stat-label">Model answer</span>
          <div className="answer-box model">{item.modelAnswer || <em className="muted">None provided</em>}</div>
        </div>
      </div>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save();
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && valid) save();
        }}
      >
        <Field label={`Score (0 – ${max})`} htmlFor="score">
          <div className="row">
            <input
              ref={scoreRef}
              id="score"
              className="input"
              style={{ width: 110 }}
              type="number"
              min="0"
              max={max}
              step="0.5"
              required
              value={score}
              onChange={(e) => setScore(e.target.value)}
            />
            <div className="score-buttons">
              {[0, max / 2, max].map((v) => (
                <button key={v} type="button" className="chip" aria-pressed={Number(score) === v && score !== ''} onClick={() => setScore(String(v))}>
                  {v === 0 ? 'None (0)' : v === max ? `Full (${max})` : `Half (${v})`}
                </button>
              ))}
            </div>
          </div>
        </Field>
        <Field label="Feedback for the student" hint="Optional — shown with the published result." htmlFor="fb">
          <textarea id="fb" className="textarea" style={{ minHeight: 80 }} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
        </Field>
        <ErrorBox error={error} />
      </form>
    </Card>
  );
}

function GradedList() {
  const state = useLoad(() => get('/api/manual-grading/items?status=graded'));
  return (
    <Loading state={state}>
      {({ items }) =>
        items.length === 0 ? (
          <Card>
            <EmptyState icon={History} title="Nothing graded yet" />
          </Card>
        ) : (
          <Card bodyClass={null}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Question</th>
                    <th className="num">Score</th>
                    <th>Graded</th>
                  </tr>
                </thead>
                <tbody>
                  {items
                    .slice()
                    .reverse()
                    .map((it) => (
                      <tr key={it.id}>
                        <td>{it.studentName ?? it.studentId.slice(0, 8)}</td>
                        <td className="small" style={{ maxWidth: 380 }}>
                          <div className="truncate">{it.questionText}</div>
                          {it.feedback && <div className="xs muted truncate">“{it.feedback}”</div>}
                        </td>
                        <td className="num">
                          {it.score} / {it.maxMarks}
                        </td>
                        <td className="xs muted">{fmtRelative(it.gradedAt)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      }
    </Loading>
  );
}

export default function Grading() {
  const toast = useToast();
  const [tab, setTab] = useState('pending');
  const [examFilter, setExamFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [done, setDone] = useState(0);
  const state = useLoad(() => get('/api/manual-grading/items?status=pending'));

  const items = state.data?.items ?? [];
  const exams = useMemo(() => [...new Map(items.map((i) => [i.examId, i.examTitle])).entries()], [items]);
  const shown = items.filter((i) => examFilter === 'all' || i.examId === examFilter);
  const selected = shown.find((i) => i.id === selectedId) ?? shown[0];
  const index = selected ? shown.indexOf(selected) : -1;

  return (
    <>
      <PageHeader title="Grading" subtitle="Short answers waiting for your judgement. Objective questions are graded automatically." />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'pending', label: 'To grade', icon: PenLine, count: items.length },
          { id: 'graded', label: 'Graded', icon: History },
        ]}
      />
      {tab === 'graded' ? (
        <GradedList />
      ) : (
        <Loading state={state} skeleton={<SkeletonCard lines={6} />}>
          {() =>
            items.length === 0 ? (
              <Card>
                <EmptyState icon={ClipboardCheck} title="All caught up">
                  {done ? `You graded ${plural(done, 'answer')} this session. ` : ''}New short answers appear here when students submit.
                </EmptyState>
              </Card>
            ) : (
              <div className="split master">
                <Card bodyClass={null}>
                  <div className="card-header stack tight" style={{ alignItems: 'stretch' }}>
                    <select className="select" value={examFilter} onChange={(e) => setExamFilter(e.target.value)} aria-label="Filter by exam">
                      <option value="all">All exams ({items.length})</option>
                      {exams.map(([id, title]) => (
                        <option key={id} value={id}>
                          {title} ({items.filter((i) => i.examId === id).length})
                        </option>
                      ))}
                    </select>
                    {done > 0 && (
                      <div className="stack tight">
                        <span className="xs muted">
                          {done} graded this session · {items.length} left
                        </span>
                        <Progress value={done} max={done + items.length} tone="success" label="Session progress" />
                      </div>
                    )}
                  </div>
                  <div className="list" style={{ maxHeight: 560, overflowY: 'auto' }}>
                    {shown.map((it) => (
                      <button
                        key={it.id}
                        className="list-item clickable menu-item"
                        style={{ borderRadius: 0, alignItems: 'flex-start', background: it.id === selected?.id ? 'var(--primary-soft)' : undefined }}
                        onClick={() => setSelectedId(it.id)}
                        aria-current={it.id === selected?.id}
                      >
                        <Avatar name={it.studentName ?? '?'} />
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="small strong">{it.studentName ?? 'Student'}</div>
                          <div className="xs muted truncate">{it.questionText}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </Card>
                {selected ? (
                  <GradePanel
                    item={selected}
                    position={`${index + 1} of ${shown.length}`}
                    onSaved={(r) => {
                      setDone((n) => n + 1);
                      window.dispatchEvent(new Event('exam:grading-changed')); // refresh the sidebar badge now
                      if (r.attemptComplete) toast.success('Attempt fully graded', 'The result is ready to publish on the exam page.');
                      setSelectedId(shown[index + 1]?.id ?? null);
                      state.reload();
                    }}
                  />
                ) : (
                  <Card>
                    <EmptyState icon={CheckCircle2} title="Nothing left for this exam" />
                  </Card>
                )}
              </div>
            )
          }
        </Loading>
      )}
    </>
  );
}
