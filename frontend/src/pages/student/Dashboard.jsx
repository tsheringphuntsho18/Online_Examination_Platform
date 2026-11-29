import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Award, CalendarClock, CheckCircle2, Clock, PlayCircle, RotateCcw, Timer, TrendingUp } from 'lucide-react';
import { get, ApiError } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Loading,
  PageHeader,
  Progress,
  SkeletonCard,
  Stat,
  fmtDate,
  fmtDuration,
  fmtRelative,
  greeting,
  pct,
  plural,
  useLoad,
  useNow,
} from '../../components/ui.jsx';
import { NotificationList } from '../Notifications.jsx';

async function loadExams() {
  const { schedules, serverNow } = await get('/api/schedules/mine');
  const offset = Date.parse(serverNow) - Date.now();
  const withAttempts = await Promise.all(
    schedules.map(async (s) => {
      if (s.state === 'upcoming') return s;
      try {
        const { attempt } = await get(`/api/sessions/by-schedule/${s.id}`);
        return { ...s, attempt };
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return s;
        throw e;
      }
    }),
  );
  return { schedules: withAttempts, offset };
}

function OpenExamCard({ s, now }) {
  const nav = useNavigate();
  const a = s.attempt;
  const closesIn = Date.parse(s.endAt) - now;
  const status = a?.status === 'submitted' ? 'submitted' : a?.status === 'active' && Date.parse(a.deadline) > now ? 'active' : a ? 'ended' : 'new';
  return (
    <div className="card exam-card interactive accent">
      <div className="card-body stack tight">
        <div className="row between nowrap">
          <h3 className="truncate">{s.examTitle}</h3>
          {status === 'submitted' ? (
            <Badge tone="success" icon={CheckCircle2}>
              Submitted
            </Badge>
          ) : status === 'active' ? (
            <Badge tone="warning" dot>
              In progress
            </Badge>
          ) : (
            <Badge tone="success" dot>
              Open now
            </Badge>
          )}
        </div>
        <div className="when">
          <Timer aria-hidden /> {s.durationMinutes} minutes
        </div>
        <div className="when">
          <Clock aria-hidden /> Window closes in <strong className="num">{fmtDuration(closesIn)}</strong>
        </div>
        {status === 'active' && (
          <div className="when" style={{ color: 'var(--warning)' }}>
            <RotateCcw aria-hidden /> {fmtDuration(Date.parse(a.deadline) - now)} left on your attempt
          </div>
        )}
      </div>
      <div className="card-footer row between">
        <span className="xs muted">Opened {fmtRelative(s.startAt, now)}</span>
        {status === 'new' && (
          <Button variant="primary" icon={PlayCircle} onClick={() => nav(`/exam/${s.id}`)}>
            Start exam
          </Button>
        )}
        {status === 'active' && (
          <Button variant="primary" icon={RotateCcw} onClick={() => nav(`/exam/${s.id}`)}>
            Resume
          </Button>
        )}
        {status === 'submitted' && <span className="small subtle">Results after publication</span>}
        {status === 'ended' && <span className="small subtle">Time is up</span>}
      </div>
    </div>
  );
}

export default function StudentDashboard() {
  const { user } = useAuth();
  const exams = useLoad(loadExams);
  const results = useLoad(() => get('/api/results/mine'));
  const now = useNow(1000) + (exams.data?.offset ?? 0);
  // keep window states fresh (an upcoming exam opens without a manual reload)
  const reloadExams = exams.reload;
  useEffect(() => {
    const t = setInterval(reloadExams, 60_000);
    return () => clearInterval(t);
  }, [reloadExams]);

  const list = exams.data?.schedules ?? [];
  const open = list.filter((s) => s.state === 'open');
  const upcoming = list.filter((s) => s.state === 'upcoming');
  const past = list.filter((s) => s.state === 'closed');
  const rs = results.data?.results ?? [];
  const avg = rs.length ? rs.reduce((sum, r) => sum + (r.percent ?? 0), 0) / rs.length : null;
  const submitted = list.filter((s) => s.attempt?.status === 'submitted').length;

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${user.fullName.split(' ')[0]}`}
        subtitle={new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
      />

      <div className="grid-stats">
        <Stat icon={PlayCircle} tone="success" label="Open now" value={exams.data ? open.length : '–'} hint="Exams you can take" />
        <Stat icon={CalendarClock} label="Upcoming" value={exams.data ? upcoming.length : '–'} hint={upcoming[0] ? `Next ${fmtRelative(upcoming[0].startAt, now)}` : 'Nothing scheduled'} />
        <Stat icon={CheckCircle2} tone="violet" label="Submitted" value={exams.data ? submitted : '–'} hint="This term" />
        <Stat icon={TrendingUp} tone="warning" label="Average score" value={avg === null ? '–' : pct(avg)} hint={plural(rs.length, 'published result')} />
      </div>

      <div className="split">
        <div className="stack loose">
          <section className="stack">
            <h2>Available now</h2>
            <Loading state={exams} skeleton={<div className="grid-3"><SkeletonCard /><SkeletonCard /></div>}>
              {() =>
                open.length === 0 ? (
                  <Card>
                    <EmptyState icon={CalendarClock} title="No open exams right now">
                      When a teacher opens an exam window for one of your courses it shows up here.
                    </EmptyState>
                  </Card>
                ) : (
                  <div className="grid-3">
                    {open.map((s) => (
                      <OpenExamCard key={s.id} s={s} now={now} />
                    ))}
                  </div>
                )
              }
            </Loading>
          </section>

          {upcoming.length > 0 && (
            <Card title="Upcoming" icon={CalendarClock} bodyClass={null}>
              <div className="list">
                {upcoming.map((s) => (
                  <div className="list-item" key={s.id}>
                    <div className="list-icon info">
                      <CalendarClock aria-hidden />
                    </div>
                    <div className="grow">
                      <div className="strong small">{s.examTitle}</div>
                      <div className="xs muted">
                        {fmtDate(s.startAt)} · {s.durationMinutes} min
                      </div>
                    </div>
                    <Badge tone="info">opens {fmtRelative(s.startAt, now)}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {past.length > 0 && (
            <Card title="Past windows" bodyClass={null}>
              <div className="list">
                {past.slice(0, 5).map((s) => (
                  <div className="list-item" key={s.id}>
                    <div className="grow">
                      <div className="small strong">{s.examTitle}</div>
                      <div className="xs muted">Closed {fmtRelative(s.endAt, now)}</div>
                    </div>
                    {s.attempt?.status === 'submitted' ? <Badge tone="success">Submitted</Badge> : <Badge>Missed</Badge>}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>

        <div className="stack loose">
          <Card title="Results" icon={Award} bodyClass={null}>
            <Loading state={results}>
              {() =>
                rs.length === 0 ? (
                  <EmptyState icon={Award} title="No results yet">
                    Published results appear here.
                  </EmptyState>
                ) : (
                  <div className="list">
                    {rs.map((r) => (
                      <Link key={r.attemptId} to={`/results/${r.attemptId}`} className="list-item clickable" style={{ color: 'inherit', textDecoration: 'none' }}>
                        <div className="grow stack tight">
                          <div className="row between nowrap">
                            <span className="small strong truncate">{r.examTitle}</span>
                            <Badge tone={r.passed ? 'success' : 'danger'}>{r.passed ? 'Passed' : 'Not passed'}</Badge>
                          </div>
                          <div className="row nowrap">
                            <Progress value={r.percent ?? 0} tone={r.passed ? 'success' : 'danger'} label="Score" />
                            <span className="xs num subtle" style={{ minWidth: 70, textAlign: 'right' }}>
                              {r.totalScore}/{r.maxScore}
                            </span>
                          </div>
                          <span className="xs" style={{ color: 'var(--primary-text)' }}>
                            View details <ArrowRight size={12} style={{ verticalAlign: -2 }} />
                          </span>
                        </div>
                      </Link>
                    ))}
                  </div>
                )
              }
            </Loading>
          </Card>
          <Card title="Latest notifications" bodyClass={null} actions={<Link className="small" to="/notifications">See all</Link>}>
            <NotificationList limit={4} compact />
          </Card>
        </div>
      </div>
    </>
  );
}
