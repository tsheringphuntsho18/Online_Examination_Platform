// Exam taking. The deadline is enforced by the server; the timer here is derived from the server clock.
// Answers autosave (800 ms after a change + every 10 s + on page unload) and survive refreshes/restarts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  Eye,
  Flag,
  Keyboard,
  ListChecks,
  Loader2,
  Play,
  Send,
  ShieldCheck,
  Timer,
  WifiOff,
} from 'lucide-react';
import { api, get, post, ApiError } from '../../api.js';
import { Badge, Button, Card, ErrorBox, Progress, TypeBadge, fmtClock, fmtDate, fmtTime, plural } from '../../components/ui.jsx';
import { Modal, useToast } from '../../components/feedback.jsx';

const FLUSH_EVERY_MS = 10_000;
const DEBOUNCE_MS = 800;
const PROCTOR_THROTTLE_MS = 3000;
const FINISHED = ['ALREADY_SUBMITTED', 'DEADLINE_PASSED', 'ATTEMPT_SUBMITTED'];
const LETTERS = 'ABCDEFGHIJ';

const isAnswered = (v) => v !== undefined && v !== null && v !== '';

function loadFlags(attemptId) {
  try {
    return new Set(JSON.parse(localStorage.getItem(`exam.flags.${attemptId}`) || '[]'));
  } catch {
    return new Set();
  }
}
function saveFlags(attemptId, set) {
  try {
    localStorage.setItem(`exam.flags.${attemptId}`, JSON.stringify([...set]));
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------ briefing (before the clock starts)
function Briefing({ schedule, onStart, busy, error }) {
  const nav = useNavigate();
  return (
    <div className="exam-shell">
      <div className="done-screen" style={{ maxWidth: 640, textAlign: 'left' }}>
        <Button variant="ghost" icon={ArrowLeft} onClick={() => nav('/student')}>
          Dashboard
        </Button>
        <Card className="accent" bodyClass="card-body stack">
          <div>
            <Badge tone="success" dot>
              Open now
            </Badge>
            <h1 style={{ marginTop: '0.6rem' }}>{schedule.examTitle}</h1>
            <p className="subtle" style={{ marginTop: 4 }}>
              Window closes {fmtDate(schedule.endAt)}
            </p>
          </div>
          <div className="grid-stats">
            <div className="row tight nowrap">
              <Timer size={18} className="muted" /> <span><strong>{schedule.durationMinutes} min</strong> time limit</span>
            </div>
            <div className="row tight nowrap">
              <Clock size={18} className="muted" /> <span>Ends at the latest <strong>{fmtTime(schedule.endAt)}</strong></span>
            </div>
          </div>
          <div className="stack tight">
            <h3>Before you begin</h3>
            {[
              [Timer, 'The timer starts as soon as you press Begin and keeps running if you close or refresh the page.'],
              [Cloud, 'Your answers are saved automatically while you work. You can change them until you submit.'],
              [Eye, 'Leaving this tab, switching windows, copying or pasting is recorded and visible to your teacher.'],
              [Send, 'When time runs out, your saved answers are submitted automatically.'],
            ].map(([Icon, text]) => (
              <div className="row nowrap" key={text} style={{ alignItems: 'flex-start' }}>
                <Icon size={17} style={{ color: 'var(--primary-text)', flex: 'none', marginTop: 2 }} />
                <span className="small subtle">{text}</span>
              </div>
            ))}
          </div>
          <ErrorBox error={error} />
          <div className="row">
            <Button variant="primary" size="lg" icon={Play} loading={busy} onClick={onStart}>
              Begin exam
            </Button>
            <span className="xs muted">One attempt only.</span>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Finished({ title, message }) {
  const nav = useNavigate();
  return (
    <div className="exam-shell">
      <div className="done-screen">
        <div className="big-icon">
          <CheckCircle2 aria-hidden />
        </div>
        <h1>{message}</h1>
        <p className="subtle" style={{ margin: '0.75rem 0 1.5rem' }}>
          {title ? `${title} — ` : ''}your answers are safely stored. You'll get a notification when your teacher publishes the results.
        </p>
        <Button variant="primary" size="lg" icon={ArrowLeft} onClick={() => nav('/student')}>
          Back to dashboard
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ main page
export default function ExamPage() {
  const { scheduleId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [phase, setPhase] = useState('loading'); // loading | intro | starting | running | submitting | done | error
  const [error, setError] = useState(null);
  const [doneMsg, setDoneMsg] = useState('');
  const [schedule, setSchedule] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [flags, setFlags] = useState(new Set());
  const [current, setCurrent] = useState(0);
  const [save, setSave] = useState({ state: 'idle', at: null });
  const [online, setOnline] = useState(navigator.onLine);
  const [proctorCount, setProctorCount] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [, setTick] = useState(0);

  const offset = useRef(0); // serverNow - clientNow
  const answersRef = useRef({});
  const dirty = useRef(new Set());
  const debounce = useRef(null);
  const flushing = useRef(null);
  const retry = useRef({ n: 0, timer: null }); // failed autosaves retry with exponential backoff
  const lastProctor = useRef({});
  const warned = useRef({});
  const autoSubmitted = useRef(false);

  const finish = useCallback((msg) => {
    setDoneMsg(msg);
    setPhase('done');
  }, []);

  // ---- open the attempt (start or resume) ----
  const openAttempt = useCallback(async () => {
    const data = await post('/api/sessions', { scheduleId });
    offset.current = Date.parse(data.attempt.serverNow) - Date.now();
    const saved = await get(`/api/submissions/${data.attempt.id}`);
    const map = Object.fromEntries(saved.answers.map((a) => [a.questionId, a.answer]));
    answersRef.current = map;
    setAnswers(map);
    setAttempt(data.attempt);
    setQuestions(data.questions);
    setFlags(loadFlags(data.attempt.id));
    if (saved.submission.status === 'submitted') return finish('This exam has been submitted');
    // resume at the first unanswered question
    const firstOpen = data.questions.findIndex((q) => !isAnswered(map[q.id]));
    setCurrent(firstOpen === -1 ? 0 : firstOpen);
    setPhase('running');
    if (data.resumed) toast.info('Welcome back', 'Your attempt and saved answers were restored.');
    return undefined;
  }, [scheduleId, finish, toast]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [{ schedule: s }, existing] = await Promise.all([
          get(`/api/schedules/${scheduleId}`),
          get(`/api/sessions/by-schedule/${scheduleId}`).catch((e) => {
            if (e instanceof ApiError && e.status === 404) return null;
            throw e;
          }),
        ]);
        if (cancelled) return;
        setSchedule(s);
        if (existing?.attempt?.status === 'submitted') return finish('You have already submitted this exam');
        if (existing) await openAttempt(); // resume straight away — the clock is already running
        else setPhase('intro');
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ApiError && FINISHED.includes(e.code)) return finish('You have already submitted this exam');
        setError(e);
        setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [scheduleId, openAttempt, finish]);

  const begin = async () => {
    setPhase('starting');
    setError(null);
    try {
      await openAttempt();
    } catch (e) {
      if (e instanceof ApiError && FINISHED.includes(e.code)) return finish('You have already submitted this exam');
      setError(e);
      setPhase('intro');
    }
    return undefined;
  };

  // ---- autosave ----
  const flush = useCallback(
    async ({ keepalive = false } = {}) => {
      if (!attempt || dirty.current.size === 0) return flushing.current;
      if (flushing.current) await flushing.current;
      const ids = [...dirty.current];
      if (!ids.length) return undefined;
      dirty.current.clear();
      setSave({ state: 'saving', at: null });
      const body = { answers: ids.map((questionId) => ({ questionId, answer: answersRef.current[questionId] ?? null })) };
      flushing.current = api('PUT', `/api/submissions/${attempt.id}/answers`, body, { keepalive })
        .then((r) => {
          retry.current.n = 0;
          setSave({ state: 'saved', at: r.savedAt });
        })
        .catch((e) => {
          if (e instanceof ApiError && FINISHED.includes(e.code)) {
            finish('Time is up — your saved answers were submitted');
            return;
          }
          ids.forEach((id) => dirty.current.add(id));
          setSave({ state: 'error', at: null });
          // A pod restarting or a network blip: retry soon, backing off 1 s, 2 s, 4 s … up to 15 s.
          const delay = Math.min(1000 * 2 ** retry.current.n, 15_000);
          retry.current.n += 1;
          clearTimeout(retry.current.timer);
          retry.current.timer = setTimeout(() => flushRef.current?.(), delay);
        })
        .finally(() => {
          flushing.current = null;
        });
      return flushing.current;
    },
    [attempt, finish],
  );
  const flushRef = useRef(null);
  flushRef.current = flush;
  useEffect(() => () => clearTimeout(retry.current.timer), []);

  const setAnswer = useCallback(
    (qid, value) => {
      answersRef.current = { ...answersRef.current, [qid]: value };
      setAnswers(answersRef.current);
      dirty.current.add(qid);
      setSave((s) => ({ ...s, state: 'pending' }));
      clearTimeout(debounce.current);
      debounce.current = setTimeout(() => flush(), DEBOUNCE_MS);
    },
    [flush],
  );

  const running = phase === 'running';

  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => flush(), FLUSH_EVERY_MS);
    const onUnload = () => flush({ keepalive: true });
    const goOnline = () => {
      setOnline(true);
      flush();
    };
    const goOffline = () => setOnline(false);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      clearInterval(t);
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, [running, flush]);

  // ---- submit ----
  const submit = useCallback(
    async (auto = false) => {
      setConfirmOpen(false);
      setPhase('submitting');
      clearTimeout(debounce.current);
      await flush();
      try {
        await post(`/api/submissions/${attempt.id}/submit`);
        finish(auto ? 'Time is up — your answers were submitted' : 'Your exam was submitted');
      } catch (e) {
        if (e instanceof ApiError && FINISHED.includes(e.code)) return finish('This exam has been submitted');
        toast.error('Could not submit', `${e.message}. Your answers are saved — please try again.`);
        setPhase('running');
      }
      return undefined;
    },
    [attempt, flush, finish, toast],
  );

  // ---- timer (server clock) ----
  const remaining = attempt ? Date.parse(attempt.deadline) - (Date.now() + offset.current) : 0;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [running]);
  useEffect(() => {
    if (!running || !attempt) return;
    if (remaining <= 0) {
      // once only: if this request fails, the server's deadline sweeper submits the saved answers anyway
      if (!autoSubmitted.current) {
        autoSubmitted.current = true;
        submit(true);
      }
      return;
    }
    if (remaining <= 60_000 && !warned.current.one) {
      warned.current.one = warned.current.five = true;
      toast.warning('1 minute left', 'Your answers will be submitted automatically when time runs out.');
    } else if (remaining <= 300_000 && !warned.current.five) {
      warned.current.five = true;
      toast.warning('5 minutes left', 'Review flagged questions and make sure everything is answered.');
    }
  }, [running, attempt, remaining, submit, toast]);

  // ---- proctoring ----
  useEffect(() => {
    if (!attempt || !running) return undefined;
    const report = (type) => {
      const now = Date.now();
      if (now - (lastProctor.current[type] || 0) < PROCTOR_THROTTLE_MS) return;
      lastProctor.current[type] = now;
      setProctorCount((n) => n + 1);
      post('/api/proctoring/events', { attemptId: attempt.id, type, occurredAt: new Date(now + offset.current).toISOString() }).catch(() => {});
    };
    const handlers = {
      visibilitychange: () => document.hidden && report('tab_hidden'),
      copy: () => report('copy'),
      paste: () => report('paste'),
      contextmenu: () => report('context_menu'),
    };
    const onBlur = () => report('window_blur');
    Object.entries(handlers).forEach(([ev, h]) => document.addEventListener(ev, h));
    window.addEventListener('blur', onBlur);
    return () => {
      Object.entries(handlers).forEach(([ev, h]) => document.removeEventListener(ev, h));
      window.removeEventListener('blur', onBlur);
    };
  }, [attempt, running]);

  // ---- navigation helpers ----
  const toggleFlag = useCallback(
    (qid) => {
      setFlags((prev) => {
        const next = new Set(prev);
        next.has(qid) ? next.delete(qid) : next.add(qid);
        saveFlags(attempt.id, next);
        return next;
      });
    },
    [attempt],
  );
  const go = useCallback((i) => setCurrent((c) => Math.max(0, Math.min(questions.length - 1, typeof i === 'function' ? i(c) : i))), [questions.length]);

  // ---- keyboard shortcuts (ignored while typing in a text field) ----
  useEffect(() => {
    if (!running) return undefined;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || confirmOpen) return;
      const tag = e.target.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      const q = questions[current];
      const k = e.key.toLowerCase();
      if (e.key === 'ArrowRight' || k === 'n') go((c) => c + 1);
      else if (e.key === 'ArrowLeft' || k === 'p') go((c) => c - 1);
      else if (k === 'm') toggleFlag(q.id);
      else if (q.type === 'true_false' && (k === 't' || k === 'f')) setAnswer(q.id, k === 't');
      else if (q.type === 'mcq') {
        const idx = /^[1-9]$/.test(k) ? Number(k) - 1 : LETTERS.toLowerCase().indexOf(k);
        if (idx >= 0 && q.options[idx]) setAnswer(q.id, q.options[idx].id);
        else return;
      } else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [running, questions, current, go, toggleFlag, setAnswer, confirmOpen]);

  const answeredCount = useMemo(() => questions.filter((q) => isAnswered(answers[q.id])).length, [questions, answers]);

  // ---- render: non-running phases ----
  if (phase === 'loading')
    return (
      <div className="exam-shell">
        <div className="done-screen">
          <div className="big-icon info">
            <Loader2 className="spin" aria-hidden />
          </div>
          <h2>Preparing your exam…</h2>
        </div>
      </div>
    );
  if (phase === 'intro' || phase === 'starting') return <Briefing schedule={schedule} onStart={begin} busy={phase === 'starting'} error={error} />;
  if (phase === 'error')
    return (
      <div className="exam-shell">
        <div className="done-screen stack">
          <div className="big-icon" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>
            <AlertTriangle aria-hidden />
          </div>
          <h1>This exam can't be opened</h1>
          <ErrorBox error={error} />
          <div>
            <Button icon={ArrowLeft} onClick={() => nav('/student')}>
              Back to dashboard
            </Button>
          </div>
        </div>
      </div>
    );
  if (phase === 'done') return <Finished title={attempt?.title} message={doneMsg} />;

  // ---- render: exam ----
  const q = questions[current];
  const timerTone = remaining < 60_000 ? 'danger' : remaining < 300_000 ? 'warning' : '';
  const unanswered = questions.map((x, i) => [x, i]).filter(([x]) => !isAnswered(answers[x.id]));
  const flagged = questions.map((x, i) => [x, i]).filter(([x]) => flags.has(x.id));
  const saveView = !online
    ? ['offline', WifiOff, 'Offline — answers kept on this device']
    : {
        idle: ['', Cloud, 'All answers saved'],
        pending: ['', Cloud, 'Unsaved changes'],
        saving: ['', Loader2, 'Saving…'],
        saved: ['saved', Check, `All changes saved${save.at ? ` · ${fmtTime(save.at)}` : ''}`],
        error: ['error', CloudOff, 'Not saved — retrying'],
      }[save.state];
  const [saveTone, SaveIcon, saveText] = saveView;

  return (
    <div className="exam-shell">
      <header className="exam-top">
        <div className="exam-top-inner">
          <div className="grow" style={{ minWidth: 200 }}>
            <div className="title truncate">{attempt.title}</div>
            <div className="row tight">
              <span className="xs muted">
                {answeredCount} of {questions.length} answered
              </span>
              <span className={`save-pill ${saveTone}`} aria-live="polite">
                <SaveIcon className={save.state === 'saving' ? 'spin' : ''} aria-hidden />
                {saveText}
              </span>
            </div>
          </div>
          <div className={`timer-pill ${timerTone}`} role="timer" aria-label="Time remaining">
            <Clock aria-hidden />
            {fmtClock(remaining)}
          </div>
          <Button variant="primary" icon={Send} onClick={() => setConfirmOpen(true)} loading={phase === 'submitting'}>
            Submit
          </Button>
        </div>
        <Progress value={answeredCount} max={questions.length} tone="success" label="Questions answered" />
      </header>

      <div className="exam-body">
        <div className="stack">
          {!online && (
            <div className="callout danger">
              <WifiOff aria-hidden />
              <span>You're offline. Keep working — your answers will be saved as soon as the connection returns.</span>
            </div>
          )}
          {proctorCount > 0 && (
            <div className="callout warning">
              <Eye aria-hidden />
              <span>
                Leaving the exam window, copying or pasting is recorded ({plural(proctorCount, 'event')} so far). Please stay on this page.
              </span>
            </div>
          )}

          <Card className="question-card">
            <div className="q-meta">
              <span className="strong">
                Question {current + 1} <span className="muted">of {questions.length}</span>
              </span>
              <TypeBadge type={q.type} />
              <Badge>{plural(q.marks, 'mark')}</Badge>
              <button
                type="button"
                className={`btn sm ${flags.has(q.id) ? 'soft' : 'ghost'} right`}
                onClick={() => toggleFlag(q.id)}
                aria-pressed={flags.has(q.id)}
                style={flags.has(q.id) ? { color: 'var(--warning)', background: 'var(--warning-soft)' } : undefined}
              >
                <Flag aria-hidden /> {flags.has(q.id) ? 'Flagged' : 'Flag for review'}
              </button>
            </div>
            <p className="q-text">{q.text}</p>

            {q.type === 'mcq' && (
              <div className="choices" role="radiogroup" aria-label="Answer options">
                {q.options.map((o, i) => (
                  <button key={o.id} type="button" role="radio" aria-checked={answers[q.id] === o.id} className="choice" onClick={() => setAnswer(q.id, o.id)}>
                    <span className="key">{LETTERS[i]}</span>
                    <span className="grow">{o.text}</span>
                    {answers[q.id] === o.id && <Check className="check" aria-hidden />}
                  </button>
                ))}
              </div>
            )}
            {q.type === 'true_false' && (
              <div className="choices" role="radiogroup" aria-label="True or false">
                {[
                  [true, 'T', 'True'],
                  [false, 'F', 'False'],
                ].map(([v, key, label]) => (
                  <button key={label} type="button" role="radio" aria-checked={answers[q.id] === v} className="choice" onClick={() => setAnswer(q.id, v)}>
                    <span className="key">{key}</span>
                    <span className="grow">{label}</span>
                    {answers[q.id] === v && <Check className="check" aria-hidden />}
                  </button>
                ))}
              </div>
            )}
            {q.type === 'short_answer' && (
              <div className="field">
                <textarea
                  className="textarea"
                  rows={8}
                  aria-label="Your answer"
                  placeholder="Type your answer here…"
                  value={answers[q.id] ?? ''}
                  onChange={(e) => setAnswer(q.id, e.target.value)}
                  maxLength={5000}
                />
                <div className="hint row between">
                  <span>Saved automatically as you type.</span>
                  <span className="num">{(answers[q.id] ?? '').length} / 5000</span>
                </div>
              </div>
            )}

            <div className="row between" style={{ marginTop: '1.5rem' }}>
              <Button icon={ArrowLeft} disabled={current === 0} onClick={() => go(current - 1)}>
                Previous
              </Button>
              {current < questions.length - 1 ? (
                <Button variant="soft" onClick={() => go(current + 1)}>
                  Next <ArrowRight aria-hidden />
                </Button>
              ) : (
                <Button variant="primary" icon={ListChecks} onClick={() => setConfirmOpen(true)}>
                  Review &amp; submit
                </Button>
              )}
            </div>
          </Card>
        </div>

        <aside className="stack">
          <Card title="Questions" bodyClass="card-body stack">
            <div className="palette">
              {questions.map((x, i) => (
                <button
                  key={x.id}
                  type="button"
                  className={`${i === current ? 'current' : ''} ${isAnswered(answers[x.id]) ? 'answered' : ''} ${flags.has(x.id) ? 'flagged' : ''}`}
                  onClick={() => go(i)}
                  aria-label={`Question ${i + 1}${isAnswered(answers[x.id]) ? ', answered' : ', not answered'}${flags.has(x.id) ? ', flagged' : ''}`}
                  aria-current={i === current ? 'step' : undefined}
                >
                  {i + 1}
                </button>
              ))}
            </div>
            <div className="legend">
              <span><i className="answered" />Answered</span>
              <span><i />Not answered</span>
              <span><i className="current" />Current</span>
              <span><i className="flagged" />Flagged</span>
            </div>
            {unanswered.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => go(unanswered.find(([, i]) => i > current)?.[1] ?? unanswered[0][1])}>
                Go to next unanswered <ArrowRight aria-hidden />
              </Button>
            )}
          </Card>
          <Card title="Shortcuts" icon={Keyboard} bodyClass="card-body">
            <div className="shortcut-list">
              <span><kbd>A</kbd>–<kbd>D</kbd> / <kbd>1</kbd>–<kbd>4</kbd></span><span>Choose an option</span>
              <span><kbd>T</kbd> <kbd>F</kbd></span><span>True / False</span>
              <span><kbd>←</kbd> <kbd>→</kbd></span><span>Previous / next</span>
              <span><kbd>M</kbd></span><span>Mark / unmark for review</span>
            </div>
          </Card>
          <div className="row nowrap xs muted" style={{ alignItems: 'flex-start', padding: '0 0.25rem' }}>
            <ShieldCheck size={15} style={{ flex: 'none' }} />
            <span>The deadline is enforced by the server. If time runs out, your saved answers are submitted for you.</span>
          </div>
        </aside>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        icon={Send}
        tone={unanswered.length ? 'warning' : ''}
        title="Submit your exam?"
        description="You can't change your answers after submitting."
        footer={
          <>
            <Button onClick={() => setConfirmOpen(false)}>Keep working</Button>
            <Button variant="primary" icon={Send} onClick={() => submit(false)}>
              Submit exam
            </Button>
          </>
        }
      >
        <div className="stack">
          <div className="grid-stats" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            <div className="stack tight center">
              <span className="stat-value" style={{ color: 'var(--success)' }}>{answeredCount}</span>
              <span className="xs muted">Answered</span>
            </div>
            <div className="stack tight center">
              <span className="stat-value" style={{ color: unanswered.length ? 'var(--danger)' : undefined }}>{unanswered.length}</span>
              <span className="xs muted">Unanswered</span>
            </div>
            <div className="stack tight center">
              <span className="stat-value" style={{ color: flagged.length ? 'var(--warning)' : undefined }}>{flagged.length}</span>
              <span className="xs muted">Flagged</span>
            </div>
          </div>
          {[
            ['Unanswered', unanswered],
            ['Flagged for review', flagged],
          ].map(
            ([label, items]) =>
              items.length > 0 && (
                <div className="stack tight" key={label}>
                  <span className="small strong">{label}</span>
                  <div className="row tight">
                    {items.map(([x, i]) => (
                      <button
                        key={x.id}
                        className="chip"
                        onClick={() => {
                          go(i);
                          setConfirmOpen(false);
                        }}
                      >
                        Q{i + 1}
                      </button>
                    ))}
                  </div>
                </div>
              ),
          )}
          <p className="xs muted">Time remaining: {fmtClock(remaining)}</p>
        </div>
      </Modal>
    </div>
  );
}
