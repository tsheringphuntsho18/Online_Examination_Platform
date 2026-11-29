import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  CalendarClock,
  CalendarPlus,
  ChartColumn,
  ChevronDown,
  ChevronRight,
  ListOrdered,
  RefreshCw,
  Rocket,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import { get, post, del } from '../../api.js';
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
  Stat,
  StatusBadge,
  Tabs,
  TypeBadge,
  fmtDate,
  fmtRelative,
  fmtTime,
  fromLocalInput,
  pct,
  plural,
  toLocalInput,
  useAction,
  useLoad,
} from '../../components/ui.jsx';
import { ColumnChart, BarList } from '../../components/charts.jsx';
import { Modal, useConfirm, useToast } from '../../components/feedback.jsx';

// ------------------------------------------------------------------ schedule modal
function ScheduleModal({ open, onClose, exam, onDone }) {
  const now = new Date();
  const [win, setWin] = useState({ startAt: toLocalInput(now), endAt: toLocalInput(new Date(now.getTime() + 2 * 3600e3)) });
  const { busy, error, run } = useAction();
  const preset = (startOffsetH, lengthH, at9 = false) => {
    const s = new Date();
    if (at9) {
      s.setDate(s.getDate() + 1);
      s.setHours(9, 0, 0, 0);
    } else s.setTime(s.getTime() + startOffsetH * 3600e3);
    setWin({ startAt: toLocalInput(s), endAt: toLocalInput(new Date(s.getTime() + lengthH * 3600e3)) });
  };
  const lengthMin = (Date.parse(win.endAt) - Date.parse(win.startAt)) / 60000;
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      await post('/api/schedules', { examId: exam.id, startAt: fromLocalInput(win.startAt), endAt: fromLocalInput(win.endAt) });
      onDone();
    });
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      icon={CalendarPlus}
      title="Schedule a window"
      description="Enrolled students can start the exam any time inside the window and are notified right away."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="sched" loading={busy}>
            Schedule
          </Button>
        </>
      }
    >
      <form id="sched" className="stack" onSubmit={submit}>
        <div className="row tight">
          <span className="xs muted">Quick:</span>
          <button type="button" className="chip" onClick={() => preset(0, 1)}>Now · 1 hour</button>
          <button type="button" className="chip" onClick={() => preset(0, 2)}>Now · 2 hours</button>
          <button type="button" className="chip" onClick={() => preset(0, 2, true)}>Tomorrow 09:00 · 2 hours</button>
        </div>
        <div className="form-grid">
          <Field label="Opens" htmlFor="opens">
            <input id="opens" className="input" type="datetime-local" required value={win.startAt} onChange={(e) => setWin({ ...win, startAt: e.target.value })} />
          </Field>
          <Field label="Closes" htmlFor="closes">
            <input id="closes" className="input" type="datetime-local" required value={win.endAt} onChange={(e) => setWin({ ...win, endAt: e.target.value })} />
          </Field>
        </div>
        {lengthMin > 0 && lengthMin < exam.durationMinutes && (
          <div className="callout warning">
            <AlertTriangle aria-hidden />
            <span className="small">
              The window ({Math.round(lengthMin)} min) is shorter than the exam ({exam.durationMinutes} min): attempts will end when the window closes.
            </span>
          </div>
        )}
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ tabs
function Overview({ exam, results, stats }) {
  const graded = results.filter((r) => r.status !== 'grading');
  // score distribution: 10 buckets of 10 %
  const buckets = Array.from({ length: 10 }, (_, i) => ({ label: `${i * 10}`, hint: `${i * 10}–${i === 9 ? 100 : i * 10 + 9}%`, value: 0 }));
  for (const r of graded) buckets[Math.min(9, Math.floor((r.percent ?? 0) / 10))].value++;
  const difficulty = [...stats.questions]
    .sort((a, b) => a.avgPercent - b.avgPercent)
    .map((q, idx) => {
      const n = exam.questions.findIndex((x) => x.id === q.questionId);
      const text = exam.questions[n]?.text ?? q.questionId;
      return { key: q.questionId, label: `Q${n + 1} · ${text}`, value: q.avgPercent, hint: `${q.answers} answers`, idx };
    });
  return (
    <div className="stack loose">
      <div className="grid-stats">
        <Stat icon={Send} label="Submissions" value={stats.submissions} hint={`${stats.autoSubmitted} at the deadline`} />
        <Stat icon={Users} tone="violet" label="Graded" value={stats.graded} hint={`${results.filter((r) => r.status === 'grading').length} still grading`} />
        <Stat icon={ChartColumn} tone="warning" label="Average" value={stats.avg === null ? '–' : `${stats.avg}`} hint={stats.maxScore ? `out of ${stats.maxScore}` : 'No grades yet'} />
        <Stat icon={Award} tone="success" label="Pass rate" value={pct(stats.passRate)} hint={`Pass mark ${exam.passMarkPercent}%`} />
        <Stat icon={AlertTriangle} tone="danger" label="Flagged" value={stats.flaggedAttempts} hint="Proctoring alerts" />
      </div>
      <div className="grid-2">
        <Card title="Score distribution">
          {graded.length === 0 ? (
            <EmptyState icon={ChartColumn} title="No graded attempts yet" />
          ) : (
            <ColumnChart data={buckets} xLabel="Score (%)" valueLabel="Students" />
          )}
        </Card>
        <Card title="Question difficulty — average score, hardest first">
          {difficulty.length === 0 ? <EmptyState icon={ListOrdered} title="No data yet" /> : <BarList data={difficulty} valueLabel="Average score" />}
        </Card>
      </div>
    </div>
  );
}

function Windows({ schedules, onSchedule, onDeleted, canSchedule }) {
  const confirm = useConfirm();
  const toast = useToast();
  const remove = async (s) => {
    const ok = await confirm({ title: 'Delete this window?', message: `${fmtDate(s.startAt)} → ${fmtDate(s.endAt)}. Students were notified when it was created.`, confirmLabel: 'Delete', tone: 'danger' });
    if (!ok) return;
    try {
      await del(`/api/schedules/${s.id}`);
      toast.success('Window deleted');
      onDeleted();
    } catch (e) {
      toast.error('Could not delete', e.message);
    }
  };
  return (
    <Card bodyClass={null} title="Windows" icon={CalendarClock} actions={canSchedule && <Button size="sm" variant="primary" icon={CalendarPlus} onClick={onSchedule}>Schedule</Button>}>
      {schedules.length === 0 ? (
        <EmptyState icon={CalendarClock} title="Not scheduled yet" action={canSchedule && <Button variant="primary" icon={CalendarPlus} onClick={onSchedule}>Schedule a window</Button>}>
          {canSchedule ? 'Open a window so enrolled students can take the exam.' : 'Publish the exam first.'}
        </EmptyState>
      ) : (
        <div className="list">
          {schedules.map((s) => (
            <div key={s.id} className="list-item">
              <div className={`list-icon ${s.state === 'open' ? 'success' : s.state === 'upcoming' ? 'info' : ''}`}>
                <CalendarClock aria-hidden />
              </div>
              <div className="grow">
                <div className="small strong">
                  {fmtDate(s.startAt)} → {fmtTime(s.endAt)}
                </div>
                <div className="xs muted">
                  {s.state === 'open' ? `Closes ${fmtRelative(s.endAt)}` : s.state === 'upcoming' ? `Opens ${fmtRelative(s.startAt)}` : `Closed ${fmtRelative(s.endAt)}`}
                </div>
              </div>
              <StatusBadge status={s.state} />
              {s.state === 'upcoming' && <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(s)} aria-label="Delete window" />}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Results({ exam, data, reload }) {
  const confirm = useConfirm();
  const toast = useToast();
  const { busy, run } = useAction();
  const { results, counts } = data;
  const publish = async () => {
    const ok = await confirm({
      title: `Publish ${plural(counts.graded, 'result')}?`,
      message: `Students are notified immediately.${counts.grading ? ` ${counts.grading} attempt(s) still being graded stay hidden until you publish again.` : ''}`,
      confirmLabel: 'Publish',
    });
    if (!ok) return;
    const r = await run(() => post(`/api/results/exams/${exam.id}/publish`));
    if (r) {
      toast.success(`Published ${plural(r.published, 'result')}`, r.pending ? `${r.pending} still being graded.` : 'Students have been notified.');
      reload();
    }
  };
  return (
    <Card
      bodyClass={null}
      title="Results"
      icon={Award}
      actions={
        <>
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={reload}>
            Refresh
          </Button>
          <Button size="sm" variant="primary" icon={Send} disabled={!counts.graded} loading={busy} onClick={publish}>
            Publish graded results{counts.graded ? ` (${counts.graded})` : ''}
          </Button>
        </>
      }
    >
      <div className="row tight" style={{ padding: '0.75rem 1.25rem', borderBottom: '1px solid var(--border)' }}>
        <Badge tone="warning" dot>{counts.grading} grading</Badge>
        <Badge tone="info" dot>{counts.graded} ready to publish</Badge>
        <Badge tone="success" dot>{counts.published} published</Badge>
      </div>
      {results.length === 0 ? (
        <EmptyState icon={Award} title="No submissions yet">Results appear here as students submit.</EmptyState>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Score</th>
                <th>Status</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.attemptId}>
                  <td>
                    <div className="row nowrap">
                      <Avatar name={r.studentName ?? '?'} />
                      <span className="strong">{r.studentName ?? r.studentId.slice(0, 8)}</span>
                    </div>
                  </td>
                  <td style={{ minWidth: 200 }}>
                    {r.status === 'grading' ? (
                      <span className="muted small">Awaiting manual grading</span>
                    ) : (
                      <div className="row nowrap">
                        <Progress value={r.percent ?? 0} tone={r.passed ? 'success' : 'danger'} label="Score" />
                        <span className="small num" style={{ minWidth: 92, textAlign: 'right' }}>
                          {r.totalScore}/{r.maxScore} · {pct(r.percent)}
                        </span>
                      </div>
                    )}
                  </td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                  <td>{r.passed == null ? '—' : r.passed ? <Badge tone="success">Passed</Badge> : <Badge tone="danger">Not passed</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function AttemptEvents({ attemptId }) {
  const state = useLoad(() => get(`/api/proctoring/attempts/${attemptId}/events`), [attemptId]);
  return (
    <Loading state={state}>
      {({ events }) => (
        <div className="stack tight" style={{ padding: '0.25rem 0 0.5rem 3rem' }}>
          {events.map((e) => (
            <div key={e.id} className="row tight small">
              <span className="mono muted">{fmtTime(e.occurredAt)}</span>
              <Badge tone="danger">{e.type.replace('_', ' ')}</Badge>
            </div>
          ))}
        </div>
      )}
    </Loading>
  );
}

function Proctoring({ flags, threshold }) {
  const [openId, setOpenId] = useState(null);
  if (!flags.length)
    return (
      <Card>
        <EmptyState icon={AlertTriangle} title="No browser events recorded">Tab switches, focus loss and copy/paste during attempts are listed here.</EmptyState>
      </Card>
    );
  return (
    <Card bodyClass={null} title={`Proctoring · flagged at ${threshold}+ events`} icon={AlertTriangle}>
      <div className="list">
        {flags.map((f) => (
          <div key={f.attemptId}>
            <button className="list-item clickable menu-item" style={{ borderRadius: 0 }} onClick={() => setOpenId(openId === f.attemptId ? null : f.attemptId)} aria-expanded={openId === f.attemptId}>
              {openId === f.attemptId ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
              <Avatar name={f.studentName ?? '?'} />
              <div className="grow">
                <div className="small strong">{f.studentName ?? f.studentId}</div>
                <div className="xs muted">
                  Last: {f.lastType?.replace('_', ' ')} · {fmtRelative(f.lastEventAt)}
                </div>
              </div>
              <Badge tone={f.flagCount >= threshold ? 'danger' : 'warning'}>{plural(f.flagCount, 'event')}</Badge>
            </button>
            {openId === f.attemptId && <AttemptEvents attemptId={f.attemptId} />}
          </div>
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ page
export default function ExamDetail() {
  const { id } = useParams();
  const toast = useToast();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'overview';
  const setTab = (t) => setParams({ tab: t }, { replace: true });
  const exam = useLoad(() => get(`/api/exams/${id}`), [id]);
  const schedules = useLoad(() => get(`/api/schedules?examId=${id}`), [id]);
  const results = useLoad(() => get(`/api/results/exams/${id}`), [id]);
  const stats = useLoad(() => get(`/api/analytics/exams/${id}/stats`), [id]);
  const flags = useLoad(() => get(`/api/proctoring/flags?examId=${id}`), [id]);
  const [scheduleOpen, setScheduleOpen] = useState(params.get('schedule') === '1');
  const pub = useAction();

  const publish = async () => {
    const ok = await confirm({ title: 'Publish this exam?', message: 'The question list is locked after publishing. You can then schedule windows.', confirmLabel: 'Publish' });
    if (!ok) return;
    const r = await pub.run(() => post(`/api/exams/${id}/publish`));
    if (r) {
      toast.success('Exam published', 'Schedule a window so students can take it.');
      exam.reload();
      setScheduleOpen(true);
    } else toast.error('Could not publish');
  };

  return (
    <Loading state={exam} skeleton={<SkeletonCard lines={6} />}>
      {({ exam: e }) => (
        <>
          <PageHeader
            crumbs={[['/teacher/exams', 'Exams'], [null, e.title]]}
            title={
              <span className="row tight">
                {e.title} <StatusBadge status={e.status} />
              </span>
            }
            subtitle={`${plural(e.questionCount, 'question')} · ${e.totalMarks} marks · ${e.durationMinutes} min · pass ${e.passMarkPercent}%${e.rules?.shuffleQuestions ? ' · shuffled' : ''}`}
            actions={
              e.status === 'draft' ? (
                <Button variant="primary" icon={Rocket} loading={pub.busy} onClick={publish}>
                  Publish exam
                </Button>
              ) : (
                <Button variant="primary" icon={CalendarPlus} onClick={() => setScheduleOpen(true)}>
                  Schedule window
                </Button>
              )
            }
          />
          {e.status === 'draft' && (
            <div className="callout warning">
              <AlertTriangle aria-hidden />
              <span className="small">This exam is a draft. Students can't see it until you publish it and schedule a window.</span>
            </div>
          )}
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'overview', label: 'Overview', icon: ChartColumn },
              { id: 'windows', label: 'Windows', icon: CalendarClock, count: schedules.data?.schedules.length },
              { id: 'results', label: 'Results', icon: Award, count: results.data?.results.length },
              { id: 'proctoring', label: 'Proctoring', icon: AlertTriangle, count: flags.data?.flags.length },
              { id: 'questions', label: 'Questions', icon: ListOrdered, count: e.questionCount },
            ]}
          />

          {tab === 'overview' && (
            <Loading state={{ ...stats, data: stats.data && results.data ? true : null, loading: stats.loading || results.loading, error: stats.error || results.error }}>
              {() => <Overview exam={e} results={results.data.results} stats={stats.data.stats} />}
            </Loading>
          )}
          {tab === 'windows' && (
            <Loading state={schedules}>
              {({ schedules: list }) => <Windows schedules={list} canSchedule={e.status === 'published'} onSchedule={() => setScheduleOpen(true)} onDeleted={schedules.reload} />}
            </Loading>
          )}
          {tab === 'results' && <Loading state={results}>{(data) => <Results exam={e} data={data} reload={() => { results.reload(); stats.reload(); }} />}</Loading>}
          {tab === 'proctoring' && <Loading state={flags}>{({ flags: list, threshold }) => <Proctoring flags={list} threshold={threshold} />}</Loading>}
          {tab === 'questions' && (
            <div className="stack">
              {e.questions.map((q, i) => (
                <Card key={q.id} bodyClass="card-body stack tight">
                  <div className="row">
                    <span className="strong">Q{i + 1}</span>
                    <TypeBadge type={q.type} />
                    <Badge>{plural(q.marks, 'mark')}</Badge>
                  </div>
                  <p>{q.text}</p>
                  {q.type === 'mcq' && (
                    <div className="row tight">
                      {q.options.map((o) => (
                        <span key={o.id} className={`badge ${o.id === q.correctAnswer ? 'success' : ''}`}>
                          {o.id.toUpperCase()}. {o.text}
                        </span>
                      ))}
                    </div>
                  )}
                  {q.type === 'true_false' && <Badge tone="success">{q.correctAnswer ? 'True' : 'False'}</Badge>}
                  {q.type === 'short_answer' && q.correctAnswer && <span className="small subtle">Model answer: {q.correctAnswer}</span>}
                </Card>
              ))}
            </div>
          )}

          {e.status === 'published' && (
            <ScheduleModal
              open={scheduleOpen}
              exam={e}
              onClose={() => setScheduleOpen(false)}
              onDone={() => {
                setScheduleOpen(false);
                toast.success('Window scheduled', 'Enrolled students have been notified.');
                schedules.reload();
                setTab('windows');
              }}
            />
          )}
        </>
      )}
    </Loading>
  );
}
