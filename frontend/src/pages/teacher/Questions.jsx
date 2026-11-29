import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Archive, CheckCircle2, CircleDot, FilePlus2, Library, Pencil, Plus, ToggleLeft, Type, X } from 'lucide-react';
import { get, post, patch, del } from '../../api.js';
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
  Segmented,
  SkeletonCard,
  TypeBadge,
  plural,
  useAction,
  useLoad,
} from '../../components/ui.jsx';
import { Modal, useConfirm, useToast } from '../../components/feedback.jsx';

const LETTERS = 'abcdefghij';
const blank = (courseId = '') => ({ type: 'mcq', text: '', marks: 1, courseId, category: '', options: ['', '', '', ''], correct: 'a', model: '', tf: true });

function fromQuestion(q) {
  return {
    type: q.type,
    text: q.text,
    marks: q.marks,
    courseId: q.courseId || '',
    category: q.category || '',
    options: q.type === 'mcq' ? q.options.map((o) => o.text) : ['', '', '', ''],
    correct: q.type === 'mcq' ? LETTERS[q.options.findIndex((o) => o.id === q.correctAnswer)] || 'a' : 'a',
    model: q.type === 'short_answer' ? q.correctAnswer || '' : '',
    tf: q.type === 'true_false' ? q.correctAnswer : true,
  };
}

function toBody(f) {
  const base = { type: f.type, text: f.text, marks: Number(f.marks), courseId: f.courseId || null, category: f.category || null };
  if (f.type === 'mcq') {
    const options = f.options.map((t, i) => ({ id: LETTERS[i], text: t.trim() })).filter((o) => o.text);
    return { ...base, options, correctAnswer: f.correct };
  }
  if (f.type === 'true_false') return { ...base, options: [], correctAnswer: f.tf };
  return { ...base, options: [], correctAnswer: f.model || null };
}

function QuestionEditor({ open, onClose, courses, initial, editing, onSaved }) {
  const [f, setF] = useState(initial);
  const { busy, error, run } = useAction();
  useEffect(() => setF(initial), [initial]);
  const set = (patchObj) => setF((x) => ({ ...x, ...patchObj }));

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const body = toBody(f);
      const { question } = editing ? await patch(`/api/questions/${editing.id}`, body) : await post('/api/questions', body);
      onSaved(question, !editing);
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      icon={editing ? Pencil : FilePlus2}
      title={editing ? 'Edit question' : 'New question'}
      description="Correct answers are never sent to students during an exam."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="q-form" loading={busy}>
            {editing ? 'Save changes' : 'Add question'}
          </Button>
        </>
      }
    >
      <form id="q-form" className="stack" onSubmit={submit}>
        <Segmented
          label="Question type"
          value={f.type}
          onChange={(type) => set({ type })}
          options={[
            { value: 'mcq', label: 'Multiple choice', icon: CircleDot },
            { value: 'true_false', label: 'True / False', icon: ToggleLeft },
            { value: 'short_answer', label: 'Short answer', icon: Type },
          ]}
        />
        <Field label="Question" htmlFor="q-text">
          <textarea id="q-text" className="textarea" required value={f.text} onChange={(e) => set({ text: e.target.value })} placeholder="Write the question students will see…" />
        </Field>

        {f.type === 'mcq' && (
          <div className="stack tight">
            <span className="label small strong subtle">Options — click a letter to mark the correct answer</span>
            {f.options.map((o, i) => (
              <div className="option-row" key={i}>
                <button type="button" className="radio-key" role="radio" aria-checked={f.correct === LETTERS[i]} aria-label={`Mark option ${LETTERS[i].toUpperCase()} as correct`} onClick={() => set({ correct: LETTERS[i] })}>
                  {LETTERS[i].toUpperCase()}
                </button>
                <input className="input" value={o} placeholder={`Option ${LETTERS[i].toUpperCase()}`} onChange={(e) => set({ options: f.options.map((x, j) => (j === i ? e.target.value : x)) })} />
                <IconButton
                  icon={X}
                  label="Remove option"
                  disabled={f.options.length <= 2}
                  onClick={() => {
                    const options = f.options.filter((_, j) => j !== i);
                    set({ options, correct: LETTERS[Math.min(LETTERS.indexOf(f.correct), options.length - 1)] });
                  }}
                />
              </div>
            ))}
            {f.options.length < 8 && (
              <div>
                <Button type="button" size="sm" variant="ghost" icon={Plus} onClick={() => set({ options: [...f.options, ''] })}>
                  Add option
                </Button>
              </div>
            )}
          </div>
        )}
        {f.type === 'true_false' && (
          <Field label="Correct answer">
            <Segmented label="Correct answer" value={f.tf} onChange={(tf) => set({ tf })} options={[{ value: true, label: 'True' }, { value: false, label: 'False' }]} />
          </Field>
        )}
        {f.type === 'short_answer' && (
          <Field label="Model answer" hint="Shown to the teacher while grading. Optional." htmlFor="model">
            <textarea id="model" className="textarea" value={f.model} onChange={(e) => set({ model: e.target.value })} />
          </Field>
        )}

        <div className="form-grid">
          <Field label="Course" htmlFor="q-course">
            <select id="q-course" className="select" value={f.courseId} onChange={(e) => set({ courseId: e.target.value })}>
              <option value="">No course</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Marks" htmlFor="q-marks">
            <input id="q-marks" className="input" type="number" min="0.5" step="0.5" required value={f.marks} onChange={(e) => set({ marks: e.target.value })} />
          </Field>
          <Field label="Category" htmlFor="q-cat" hint="Optional, e.g. Kubernetes">
            <input id="q-cat" className="input" value={f.category} onChange={(e) => set({ category: e.target.value })} />
          </Field>
        </div>
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

function AnswerPreview({ q }) {
  if (q.type === 'mcq')
    return (
      <div className="row tight">
        {q.options.map((o) => (
          <span key={o.id} className={`badge ${o.id === q.correctAnswer ? 'success' : ''}`}>
            {o.id === q.correctAnswer && <CheckCircle2 aria-hidden />}
            {o.id.toUpperCase()}. {o.text}
          </span>
        ))}
      </div>
    );
  if (q.type === 'true_false')
    return (
      <Badge tone="success" icon={CheckCircle2}>
        {q.correctAnswer ? 'True' : 'False'}
      </Badge>
    );
  return <span className="small subtle">{q.correctAnswer ? `Model answer: ${q.correctAnswer}` : 'No model answer'}</span>;
}

export default function Questions() {
  const toast = useToast();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const courses = useLoad(() => get('/api/courses'));
  const [courseId, setCourseId] = useState('');
  const [type, setType] = useState('all');
  const [q, setQ] = useState('');
  const list = useLoad(() => get(`/api/questions?limit=200${courseId ? `&courseId=${courseId}` : ''}`), [courseId]);
  const [editor, setEditor] = useState({ open: params.get('new') === '1', initial: blank(), editing: null });

  const openNew = () => setEditor({ open: true, initial: blank(courseId), editing: null });
  const close = () => {
    setEditor((e) => ({ ...e, open: false }));
    if (params.get('new')) setParams({});
  };

  const archive = async (question) => {
    const ok = await confirm({
      title: 'Archive this question?',
      message: 'It disappears from the bank. Exams that already use it keep working.',
      confirmLabel: 'Archive',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await del(`/api/questions/${question.id}`);
      toast.success('Question archived');
      list.reload();
    } catch (err) {
      toast.error('Could not archive', err.message);
    }
  };

  const all = list.data?.questions ?? [];
  const counts = all.reduce((acc, x) => ({ ...acc, [x.type]: (acc[x.type] || 0) + 1 }), {});
  const shown = all.filter((x) => (type === 'all' || x.type === type) && `${x.text} ${x.category ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const courseList = courses.data?.courses ?? [];

  return (
    <>
      <PageHeader
        title="Question bank"
        subtitle="Reusable questions for your exams."
        actions={
          <Button variant="primary" icon={Plus} onClick={openNew}>
            New question
          </Button>
        }
      />
      <div className="row">
        <div className="grow" style={{ maxWidth: 360 }}>
          <SearchInput value={q} onChange={setQ} placeholder="Search questions" />
        </div>
        <select className="select" style={{ width: 220 }} value={courseId} onChange={(e) => setCourseId(e.target.value)} aria-label="Filter by course">
          <option value="">All courses</option>
          {courseList.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code}
            </option>
          ))}
        </select>
      </div>
      <div className="row tight">
        {[
          ['all', 'All', all.length],
          ['mcq', 'Multiple choice', counts.mcq || 0],
          ['true_false', 'True / False', counts.true_false || 0],
          ['short_answer', 'Short answer', counts.short_answer || 0],
        ].map(([v, l, n]) => (
          <button key={v} className="chip" aria-pressed={type === v} onClick={() => setType(v)}>
            {l} <span className="count">{n}</span>
          </button>
        ))}
      </div>

      <Loading state={list} skeleton={<SkeletonCard lines={4} />}>
        {() =>
          shown.length === 0 ? (
            <Card>
              <EmptyState icon={Library} title={all.length ? 'No matching questions' : 'Your question bank is empty'} action={!all.length && <Button variant="primary" icon={Plus} onClick={openNew}>Add a question</Button>}>
                {all.length ? 'Try another filter or search term.' : 'Add multiple-choice, true/false and short-answer questions, then build exams from them.'}
              </EmptyState>
            </Card>
          ) : (
            <div className="stack">
              <span className="xs muted">{plural(shown.length, 'question')}</span>
              {shown.map((x) => (
                <Card key={x.id} bodyClass="card-body stack tight">
                  <div className="row nowrap" style={{ alignItems: 'flex-start' }}>
                    <div className="grow stack tight">
                      <div className="row tight">
                        <TypeBadge type={x.type} />
                        <Badge>{plural(x.marks, 'mark')}</Badge>
                        {x.category && <Badge>{x.category}</Badge>}
                        {x.courseId && <Badge tone="info">{courseList.find((c) => c.id === x.courseId)?.code ?? 'course'}</Badge>}
                      </div>
                      <p className="strong" style={{ fontWeight: 550 }}>{x.text}</p>
                      <AnswerPreview q={x} />
                    </div>
                    <div className="row tight nowrap">
                      <IconButton icon={Pencil} label="Edit question" onClick={() => setEditor({ open: true, initial: fromQuestion(x), editing: x })} />
                      <IconButton icon={Archive} label="Archive question" onClick={() => archive(x)} />
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )
        }
      </Loading>

      <QuestionEditor
        open={editor.open}
        onClose={close}
        courses={courseList}
        initial={editor.initial}
        editing={editor.editing}
        onSaved={(question, created) => {
          toast.success(created ? 'Question added' : 'Question updated');
          if (created) setEditor({ open: true, initial: { ...blank(question.courseId || ''), type: question.type, category: question.category || '' }, editing: null });
          else close();
          list.reload();
        }}
      />
    </>
  );
}
