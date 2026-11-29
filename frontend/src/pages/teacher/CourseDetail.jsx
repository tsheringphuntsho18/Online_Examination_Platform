import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BookOpen, ClipboardList, Layers, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { get, post, del } from '../../api.js';
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  ErrorBox,
  Loading,
  PageHeader,
  SearchInput,
  SkeletonCard,
  StatusBadge,
  Tabs,
  fmtDate,
  plural,
  useAction,
  useLoad,
} from '../../components/ui.jsx';
import { Modal, useConfirm, useToast } from '../../components/feedback.jsx';

async function load(id) {
  const [{ course }, { enrolments }, { users }, { exams }] = await Promise.all([
    get(`/api/courses/${id}`),
    get(`/api/courses/${id}/enrolments`),
    get('/api/users?role=student&limit=200'),
    get(`/api/exams?courseId=${id}`),
  ]);
  return { course, enrolments, students: users.filter((u) => u.status === 'active'), exams };
}

function EnrolModal({ open, onClose, candidates, courseId, onDone }) {
  const [selected, setSelected] = useState(new Set());
  const [q, setQ] = useState('');
  const { busy, error, run } = useAction();
  const shown = candidates.filter((s) => `${s.fullName} ${s.email}`.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };
  const enrol = () =>
    run(async () => {
      const r = await post(`/api/courses/${courseId}/enrolments`, { studentIds: [...selected] });
      setSelected(new Set());
      onDone(r.added);
    });
  return (
    <Modal
      open={open}
      onClose={onClose}
      icon={UserPlus}
      title="Enrol students"
      description="Enrolled students can see and take every exam scheduled for this course."
      footer={
        <>
          <span className="small subtle right" style={{ marginRight: 'auto' }}>
            {selected.size} selected
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!selected.size} onClick={enrol}>
            Enrol {selected.size || ''}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="row">
          <div className="grow">
            <SearchInput value={q} onChange={setQ} placeholder="Search by name or email" />
          </div>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(shown.map((s) => s.id)))}>
            Select all
          </Button>
        </div>
        {candidates.length === 0 ? (
          <EmptyState icon={Users} title="Everyone is enrolled">
            All active students are already in this course.
          </EmptyState>
        ) : (
          <div className="card" style={{ maxHeight: 320, overflowY: 'auto' }}>
            {shown.map((s) => (
              <label key={s.id} className="list-item clickable checkbox" style={{ display: 'flex' }}>
                <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
                <Avatar name={s.fullName} />
                <div className="grow">
                  <div className="small strong">{s.fullName}</div>
                  <div className="xs muted">{s.email}</div>
                </div>
              </label>
            ))}
          </div>
        )}
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

export default function CourseDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const state = useLoad(() => load(id), [id]);
  const [tab, setTab] = useState('students');
  const [enrolOpen, setEnrolOpen] = useState(false);
  const [q, setQ] = useState('');
  const [moduleTitle, setModuleTitle] = useState('');
  const mod = useAction();

  const candidates = useMemo(() => {
    if (!state.data) return [];
    const enrolled = new Set(state.data.enrolments.map((e) => e.studentId));
    return state.data.students.filter((s) => !enrolled.has(s.id));
  }, [state.data]);

  const remove = async (e) => {
    const ok = await confirm({
      title: `Remove ${e.fullName ?? 'this student'}?`,
      message: 'They will no longer see exams for this course. Past results are kept.',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await del(`/api/courses/${id}/enrolments/${e.studentId}`);
      toast.success('Student removed');
      state.reload();
    } catch (err) {
      toast.error('Could not remove', err.message);
    }
  };

  return (
    <Loading state={state} skeleton={<SkeletonCard lines={6} />}>
      {({ course, enrolments, exams }) => {
        const shown = enrolments.filter((e) => `${e.fullName} ${e.email}`.toLowerCase().includes(q.toLowerCase()));
        return (
          <>
            <PageHeader
              crumbs={[['/teacher/courses', 'Courses'], [null, course.code]]}
              title={course.title}
              subtitle={course.description || undefined}
              actions={
                <>
                  <Button icon={ClipboardList} onClick={() => nav(`/teacher/exams/new?courseId=${course.id}`)}>
                    New exam
                  </Button>
                  <Button variant="primary" icon={UserPlus} onClick={() => setEnrolOpen(true)}>
                    Enrol students
                  </Button>
                </>
              }
            />
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'students', label: 'Students', icon: Users, count: enrolments.length },
                { id: 'modules', label: 'Modules', icon: Layers, count: course.modules.length },
                { id: 'exams', label: 'Exams', icon: ClipboardList, count: exams.length },
              ]}
            />

            {tab === 'students' && (
              <Card bodyClass={null}>
                <div className="card-header">
                  <div className="grow">
                    <SearchInput value={q} onChange={setQ} placeholder="Search enrolled students" />
                  </div>
                </div>
                {enrolments.length === 0 ? (
                  <EmptyState icon={Users} title="No students enrolled" action={<Button variant="primary" icon={UserPlus} onClick={() => setEnrolOpen(true)}>Enrol students</Button>} />
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Student</th>
                          <th>Enrolled</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((e) => (
                          <tr key={e.studentId}>
                            <td>
                              <div className="row nowrap">
                                <Avatar name={e.fullName ?? '?'} />
                                <div>
                                  <div className="strong">{e.fullName ?? e.studentId}</div>
                                  <div className="xs muted">{e.email}</div>
                                </div>
                              </div>
                            </td>
                            <td className="muted small">{fmtDate(e.enrolledAt)}</td>
                            <td className="num">
                              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(e)}>
                                Remove
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}

            {tab === 'modules' && (
              <Card bodyClass={null}>
                {course.modules.length === 0 ? (
                  <EmptyState icon={Layers} title="No modules yet">
                    Modules help you organise the course content.
                  </EmptyState>
                ) : (
                  <div className="list">
                    {course.modules.map((m, i) => (
                      <div key={m.id} className="list-item">
                        <div className="list-icon info">
                          <span className="strong small">{i + 1}</span>
                        </div>
                        <div className="grow strong small">{m.title}</div>
                        <span className="xs muted">Added {fmtDate(m.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <form
                  className="card-footer row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    mod.run(async () => {
                      await post(`/api/courses/${id}/modules`, { title: moduleTitle });
                      setModuleTitle('');
                      toast.success('Module added');
                      state.reload();
                    });
                  }}
                >
                  <input className="input grow" required value={moduleTitle} onChange={(e) => setModuleTitle(e.target.value)} placeholder="New module title" aria-label="New module title" />
                  <Button icon={Plus} loading={mod.busy}>
                    Add module
                  </Button>
                  <ErrorBox error={mod.error} />
                </form>
              </Card>
            )}

            {tab === 'exams' && (
              <Card bodyClass={null}>
                {exams.length === 0 ? (
                  <EmptyState icon={BookOpen} title="No exams for this course" action={<Button variant="primary" icon={Plus} onClick={() => nav(`/teacher/exams/new?courseId=${course.id}`)}>Create exam</Button>} />
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <tbody>
                        {exams.map((e) => (
                          <tr key={e.id} className="clickable" onClick={() => nav(`/teacher/exams/${e.id}`)}>
                            <td>
                              <div className="strong">{e.title}</div>
                              <div className="xs muted">
                                {plural(e.questionCount, 'question')} · {e.totalMarks} marks · {e.durationMinutes} min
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
            )}

            <EnrolModal
              open={enrolOpen}
              onClose={() => setEnrolOpen(false)}
              candidates={candidates}
              courseId={course.id}
              onDone={(n) => {
                setEnrolOpen(false);
                toast.success('Students enrolled', `${plural(n, 'student')} added to ${course.code}.`);
                state.reload();
              }}
            />
          </>
        );
      }}
    </Loading>
  );
}
