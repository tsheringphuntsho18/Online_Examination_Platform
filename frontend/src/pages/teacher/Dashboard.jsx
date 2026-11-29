import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, BookOpen, CalendarClock, CheckCircle2, ClipboardList, FilePlus2, PenLine, Plus, Radio } from 'lucide-react';
import { get } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Loading,
  PageHeader,
  SkeletonCard,
  Stat,
  StatusBadge,
  fmtDate,
  fmtRelative,
  greeting,
  plural,
  useLoad,
  useNow,
} from '../../components/ui.jsx';

async function load() {
  const [courses, exams, schedules, pending, flags] = await Promise.all([
    get('/api/courses'),
    get('/api/exams'),
    get('/api/schedules'),
    get('/api/manual-grading/items?status=pending'),
    get('/api/proctoring/flags'),
  ]);
  return { courses: courses.courses, exams: exams.exams, schedules: schedules.schedules, pending: pending.items, flags: flags.flags.filter((f) => f.flagged) };
}

export default function TeacherDashboard() {
  const { user } = useAuth();
  const nav = useNavigate();
  const state = useLoad(load);
  const now = useNow(30000);

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${user.fullName.split(' ')[0]}`}
        subtitle="Here's what needs your attention today."
        actions={
          <>
            <Button icon={FilePlus2} onClick={() => nav('/teacher/questions?new=1')}>
              New question
            </Button>
            <Button variant="primary" icon={Plus} onClick={() => nav('/teacher/exams/new')}>
              New exam
            </Button>
          </>
        }
      />
      <Loading state={state} skeleton={<div className="grid-stats"><SkeletonCard /><SkeletonCard /><SkeletonCard /></div>}>
        {({ courses, exams, schedules, pending, flags }) => {
          const students = courses.reduce((s, c) => s + (c.enrolmentCount || 0), 0);
          const live = schedules.filter((s) => s.state === 'open');
          const upcoming = schedules.filter((s) => s.state === 'upcoming').sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
          const drafts = exams.filter((e) => e.status === 'draft');
          const byExam = Object.values(
            pending.reduce((acc, it) => {
              acc[it.examId] ??= { examId: it.examId, title: it.examTitle, n: 0 };
              acc[it.examId].n++;
              return acc;
            }, {}),
          );
          const attention = [
            ...byExam.map((g) => ({
              key: `g${g.examId}`,
              icon: PenLine,
              tone: 'warning',
              title: `${plural(g.n, 'answer')} to grade`,
              sub: g.title,
              to: '/teacher/grading',
              cta: 'Grade',
            })),
            ...flags.slice(0, 5).map((f) => ({
              key: `f${f.attemptId}`,
              icon: AlertTriangle,
              tone: 'danger',
              title: `${f.studentName ?? 'A student'} — ${f.flagCount} proctoring events`,
              sub: f.examTitle,
              to: `/teacher/exams/${f.examId}?tab=proctoring`,
              cta: 'Review',
            })),
            ...drafts.slice(0, 3).map((e) => ({
              key: `d${e.id}`,
              icon: ClipboardList,
              tone: 'info',
              title: `Draft exam not published`,
              sub: e.title,
              to: `/teacher/exams/${e.id}`,
              cta: 'Open',
            })),
          ];
          return (
            <>
              <div className="grid-stats">
                <Stat icon={BookOpen} label="Courses" value={courses.length} hint={plural(students, 'enrolment')} />
                <Stat icon={ClipboardList} tone="violet" label="Exams" value={exams.length} hint={`${exams.length - drafts.length} published · ${drafts.length} draft`} />
                <Stat icon={Radio} tone="success" label="Live now" value={live.length} hint={upcoming[0] ? `Next opens ${fmtRelative(upcoming[0].startAt, now)}` : 'No upcoming windows'} />
                <Stat icon={PenLine} tone="warning" label="To grade" value={pending.length} hint={pending.length ? 'Short answers waiting' : 'All caught up'} />
              </div>

              <div className="split">
                <div className="stack loose">
                  <Card title="Needs attention" icon={AlertTriangle} bodyClass={null}>
                    {attention.length === 0 ? (
                      <EmptyState icon={CheckCircle2} title="Nothing needs you right now">
                        Grading requests, proctoring alerts and unpublished drafts show up here.
                      </EmptyState>
                    ) : (
                      <div className="list">
                        {attention.map((a) => (
                          <div key={a.key} className="list-item">
                            <div className={`list-icon ${a.tone}`}>
                              <a.icon aria-hidden />
                            </div>
                            <div className="grow">
                              <div className="small strong">{a.title}</div>
                              <div className="xs muted truncate">{a.sub}</div>
                            </div>
                            <Button size="sm" variant="soft" onClick={() => nav(a.to)}>
                              {a.cta}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  <Card title="Recent exams" icon={ClipboardList} bodyClass={null} actions={<Link className="small" to="/teacher/exams">All exams</Link>}>
                    {exams.length === 0 ? (
                      <EmptyState icon={ClipboardList} title="No exams yet" action={<Button variant="primary" icon={Plus} onClick={() => nav('/teacher/exams/new')}>Create your first exam</Button>} />
                    ) : (
                      <div className="table-wrap">
                        <table className="table">
                          <tbody>
                            {exams.slice(0, 6).map((e) => (
                              <tr key={e.id} className="clickable" onClick={() => nav(`/teacher/exams/${e.id}`)}>
                                <td>
                                  <div className="strong">{e.title}</div>
                                  <div className="xs muted">
                                    {courses.find((c) => c.id === e.courseId)?.code ?? '—'} · {plural(e.questionCount, 'question')} · {e.durationMinutes} min
                                  </div>
                                </td>
                                <td className="num">
                                  <StatusBadge status={e.status} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                </div>

                <Card title="Exam windows" icon={CalendarClock} bodyClass={null}>
                  {live.length + upcoming.length === 0 ? (
                    <EmptyState icon={CalendarClock} title="No open or upcoming windows">
                      Publish an exam and schedule a window from its page.
                    </EmptyState>
                  ) : (
                    <div className="list">
                      {[...live, ...upcoming].slice(0, 8).map((s) => (
                        <Link key={s.id} to={`/teacher/exams/${s.examId}`} className="list-item clickable" style={{ color: 'inherit', textDecoration: 'none' }}>
                          <div className={`list-icon ${s.state === 'open' ? 'success' : 'info'}`}>
                            {s.state === 'open' ? <Radio aria-hidden /> : <CalendarClock aria-hidden />}
                          </div>
                          <div className="grow">
                            <div className="small strong truncate">{s.examTitle}</div>
                            <div className="xs muted">
                              {s.state === 'open' ? `Closes ${fmtRelative(s.endAt, now)}` : `${fmtDate(s.startAt)}`}
                            </div>
                          </div>
                          {s.state === 'open' ? <Badge tone="success" dot>Live</Badge> : <ArrowRight size={16} className="muted" />}
                        </Link>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </>
          );
        }}
      </Loading>
    </>
  );
}
