// Three-step exam builder: details → questions → review.
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, FilePlus2, Library, Rocket, Save, X } from 'lucide-react';
import { get, post } from '../../api.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBox,
  Field,
  IconButton,
  Loading,
  PageHeader,
  SearchInput,
  SkeletonCard,
  TypeBadge,
  plural,
  useAction,
  useLoad,
} from '../../components/ui.jsx';
import { useToast } from '../../components/feedback.jsx';

const STEPS = ['Details', 'Questions', 'Review'];

function Steps({ step }) {
  return (
    <div className="steps" aria-label="Progress">
      {STEPS.map((s, i) => (
        <div key={s} className={`step ${i === step ? 'active' : i < step ? 'done' : ''}`} aria-current={i === step ? 'step' : undefined}>
          <span className="n">{i < step ? <Check size={13} /> : i + 1}</span>
          {s}
        </div>
      ))}
    </div>
  );
}

export default function ExamBuilder() {
  const nav = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const courses = useLoad(() => get('/api/courses'));
  const [step, setStep] = useState(0);
  const [d, setD] = useState({ courseId: params.get('courseId') || '', title: '', description: '', durationMinutes: 30, passMarkPercent: 50, shuffle: false });
  const [picked, setPicked] = useState([]); // [{ q, marks }]
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const bank = useLoad(() => (d.courseId ? get(`/api/questions?limit=200&courseId=${d.courseId}`) : Promise.resolve({ questions: [] })), [d.courseId]);
  const { busy, error, run } = useAction();

  const pickedIds = useMemo(() => new Set(picked.map((p) => p.q.id)), [picked]);
  const total = picked.reduce((s, p) => s + Number(p.marks || 0), 0);
  const course = courses.data?.courses.find((c) => c.id === d.courseId);
  const detailsValid = d.courseId && d.title.trim() && d.durationMinutes >= 1;

  const toggle = (q) => setPicked((p) => (pickedIds.has(q.id) ? p.filter((x) => x.q.id !== q.id) : [...p, { q, marks: q.marks }]));
  const move = (i, dir) =>
    setPicked((p) => {
      const n = [...p];
      [n[i], n[i + dir]] = [n[i + dir], n[i]];
      return n;
    });

  const create = (publish) =>
    run(async () => {
      const { exam } = await post('/api/exams', {
        courseId: d.courseId,
        title: d.title.trim(),
        description: d.description,
        durationMinutes: Number(d.durationMinutes),
        passMarkPercent: Number(d.passMarkPercent),
        rules: { shuffleQuestions: d.shuffle },
        questions: picked.map((p) => ({ questionId: p.q.id, marks: Number(p.marks) })),
      });
      if (publish) await post(`/api/exams/${exam.id}/publish`);
      toast.success(publish ? 'Exam published' : 'Draft saved', publish ? 'Next: schedule a window for your students.' : 'You can publish it when ready.');
      nav(`/teacher/exams/${exam.id}${publish ? '?schedule=1' : ''}`);
    });

  const questions = (bank.data?.questions ?? []).filter((q) => (type === 'all' || q.type === type) && q.text.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <PageHeader crumbs={[['/teacher/exams', 'Exams'], [null, 'New exam']]} title="Create an exam" actions={<Steps step={step} />} />

      {step === 0 && (
        <Card title="Exam details" bodyClass="card-body stack" footer={
          <div className="row between">
            <Button variant="ghost" onClick={() => nav('/teacher/exams')}>Cancel</Button>
            <Button variant="primary" disabled={!detailsValid} onClick={() => setStep(1)}>
              Choose questions <ArrowRight aria-hidden />
            </Button>
          </div>
        }>
          <Loading state={courses}>
            {({ courses: list }) =>
              list.length === 0 ? (
                <EmptyState title="Create a course first" action={<Button onClick={() => nav('/teacher/courses')}>Go to courses</Button>}>
                  Exams belong to a course so the right students can take them.
                </EmptyState>
              ) : (
                <>
                  <div className="form-grid">
                    <Field label="Course" htmlFor="course">
                      <select id="course" className="select" value={d.courseId} onChange={(e) => { setD({ ...d, courseId: e.target.value }); setPicked([]); }}>
                        <option value="">Select a course…</option>
                        {list.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} · {c.title}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Title" htmlFor="title">
                      <input id="title" className="input" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="e.g. Midterm — Kubernetes basics" />
                    </Field>
                  </div>
                  <Field label="Instructions" hint="Optional — shown to you; keep student instructions short." htmlFor="desc">
                    <textarea id="desc" className="textarea" style={{ minHeight: 80 }} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
                  </Field>
                  <div className="form-grid">
                    <Field label="Duration (minutes)" htmlFor="dur" hint="Students get this much time, or less if the window closes first.">
                      <input id="dur" className="input" type="number" min="1" max="600" value={d.durationMinutes} onChange={(e) => setD({ ...d, durationMinutes: e.target.value })} />
                    </Field>
                    <Field label="Pass mark (%)" htmlFor="pass">
                      <input id="pass" className="input" type="number" min="0" max="100" value={d.passMarkPercent} onChange={(e) => setD({ ...d, passMarkPercent: e.target.value })} />
                    </Field>
                  </div>
                  <label className="checkbox">
                    <input type="checkbox" checked={d.shuffle} onChange={(e) => setD({ ...d, shuffle: e.target.checked })} />
                    Shuffle the question order for each student
                  </label>
                </>
              )
            }
          </Loading>
        </Card>
      )}

      {step === 1 && (
        <div className="split">
          <Card title={`Question bank · ${course?.code ?? ''}`} icon={Library} bodyClass={null}>
            <div className="card-header" style={{ borderTop: 0 }}>
              <div className="grow">
                <SearchInput value={search} onChange={setSearch} placeholder="Search questions" />
              </div>
              <select className="select" style={{ width: 170 }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
                <option value="all">All types</option>
                <option value="mcq">Multiple choice</option>
                <option value="true_false">True / False</option>
                <option value="short_answer">Short answer</option>
              </select>
            </div>
            <Loading state={bank}>
              {() =>
                questions.length === 0 ? (
                  <EmptyState icon={Library} title="No questions for this course" action={<Button icon={FilePlus2} onClick={() => window.open('/teacher/questions?new=1', '_blank')}>Add questions</Button>}>
                    Questions tagged with this course appear here.
                  </EmptyState>
                ) : (
                  <div className="list" style={{ maxHeight: 520, overflowY: 'auto' }}>
                    {questions.map((q) => (
                      <label key={q.id} className="list-item clickable checkbox" style={{ display: 'flex', alignItems: 'flex-start' }}>
                        <input type="checkbox" checked={pickedIds.has(q.id)} onChange={() => toggle(q)} style={{ marginTop: 3 }} />
                        <div className="grow stack tight">
                          <span className="small">{q.text}</span>
                          <div className="row tight">
                            <TypeBadge type={q.type} />
                            <Badge>{plural(q.marks, 'mark')}</Badge>
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                )
              }
            </Loading>
          </Card>

          <Card
            title="Selected"
            actions={<Badge tone="info">{total} marks</Badge>}
            bodyClass={null}
            footer={
              <div className="row between">
                <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep(0)}>
                  Back
                </Button>
                <Button variant="primary" disabled={!picked.length} onClick={() => setStep(2)}>
                  Review <ArrowRight aria-hidden />
                </Button>
              </div>
            }
          >
            {picked.length === 0 ? (
              <EmptyState title="No questions selected">Tick questions on the left to add them.</EmptyState>
            ) : (
              <div className="list" style={{ maxHeight: 460, overflowY: 'auto' }}>
                {picked.map((p, i) => (
                  <div key={p.q.id} className="list-item" style={{ padding: '0.6rem 0.9rem', gap: '0.5rem' }}>
                    <span className="xs strong muted" style={{ width: 18 }}>{i + 1}</span>
                    <span className="small grow truncate" title={p.q.text}>{p.q.text}</span>
                    <input
                      className="input"
                      type="number"
                      min="0.5"
                      step="0.5"
                      value={p.marks}
                      onChange={(e) => setPicked((list) => list.map((x, j) => (j === i ? { ...x, marks: e.target.value } : x)))}
                      style={{ width: 64, minHeight: 30, padding: '0.2rem 0.4rem' }}
                      aria-label={`Marks for question ${i + 1}`}
                    />
                    <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => move(i, -1)} style={{ width: 28, height: 28 }} />
                    <IconButton icon={ArrowDown} label="Move down" disabled={i === picked.length - 1} onClick={() => move(i, 1)} style={{ width: 28, height: 28 }} />
                    <IconButton icon={X} label="Remove" onClick={() => toggle(p.q)} style={{ width: 28, height: 28 }} />
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {step === 2 && (
        <Card
          title="Review"
          bodyClass="card-body stack"
          footer={
            <div className="row between">
              <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep(1)}>
                Back
              </Button>
              <div className="row">
                <Button icon={Save} loading={busy} onClick={() => create(false)}>
                  Save as draft
                </Button>
                <Button variant="primary" icon={Rocket} loading={busy} onClick={() => create(true)}>
                  Create &amp; publish
                </Button>
              </div>
            </div>
          }
        >
          <div className="grid-stats">
            {[
              ['Course', course?.code],
              ['Questions', picked.length],
              ['Total marks', total],
              ['Duration', `${d.durationMinutes} min`],
              ['Pass mark', `${d.passMarkPercent}%`],
            ].map(([k, v]) => (
              <div key={k}>
                <div className="stat-label">{k}</div>
                <div className="strong" style={{ fontSize: '1.15rem' }}>{v}</div>
              </div>
            ))}
          </div>
          <h3>{d.title}</h3>
          <ol className="stack tight" style={{ paddingLeft: '1.25rem', margin: 0 }}>
            {picked.map((p) => (
              <li key={p.q.id} className="small">
                {p.q.text} <span className="muted">· {plural(Number(p.marks), 'mark')}</span>
              </li>
            ))}
          </ol>
          <div className="callout">
            <Rocket aria-hidden />
            <span className="small">Publishing locks the question list. You can still schedule as many windows as you need afterwards.</span>
          </div>
          <ErrorBox error={error} />
        </Card>
      )}
    </>
  );
}
