import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Plus, Users } from 'lucide-react';
import { get, post } from '../../api.js';
import { Button, Card, EmptyState, ErrorBox, Field, Loading, PageHeader, SearchInput, SkeletonCard, plural, useAction, useLoad } from '../../components/ui.jsx';
import { Modal, useToast } from '../../components/feedback.jsx';

function NewCourseModal({ open, onClose, onCreated }) {
  const [form, setForm] = useState({ code: '', title: '', description: '' });
  const { busy, error, run } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const { course } = await post('/api/courses', form);
      setForm({ code: '', title: '', description: '' });
      onCreated(course);
    });
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      icon={BookOpen}
      title="New course"
      description="You'll be the teacher of this course and can enrol students next."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} type="submit" form="new-course">
            Create course
          </Button>
        </>
      }
    >
      <form id="new-course" className="stack" onSubmit={submit}>
        <div className="form-grid" style={{ gridTemplateColumns: '140px 1fr' }}>
          <Field label="Code" htmlFor="code" hint="e.g. DSO202">
            <input id="code" className="input" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Title" htmlFor="title">
            <input id="title" className="input" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
        </div>
        <Field label="Description" htmlFor="desc" hint="Optional">
          <textarea id="desc" className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

export default function Courses() {
  const nav = useNavigate();
  const toast = useToast();
  const state = useLoad(() => get('/api/courses'));
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');

  return (
    <>
      <PageHeader
        title="Courses"
        subtitle="Your courses, their modules and enrolled students."
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setOpen(true)}>
            New course
          </Button>
        }
      />
      <Loading state={state} skeleton={<div className="grid-3"><SkeletonCard /><SkeletonCard /><SkeletonCard /></div>}>
        {({ courses }) => {
          const list = courses.filter((c) => `${c.code} ${c.title}`.toLowerCase().includes(q.toLowerCase()));
          if (!courses.length)
            return (
              <Card>
                <EmptyState icon={BookOpen} title="No courses yet" action={<Button variant="primary" icon={Plus} onClick={() => setOpen(true)}>Create a course</Button>}>
                  Courses group your students; exams are scheduled for everyone enrolled.
                </EmptyState>
              </Card>
            );
          return (
            <>
              {courses.length > 6 && <SearchInput value={q} onChange={setQ} placeholder="Search courses" />}
              <div className="grid-3">
                {list.map((c) => (
                  <button key={c.id} className="card interactive" style={{ textAlign: 'left', font: 'inherit', color: 'inherit', cursor: 'pointer', padding: 0 }} onClick={() => nav(`/teacher/courses/${c.id}`)}>
                    <div className="card-body stack tight">
                      <div className="row between">
                        <span className="badge info">{c.code}</span>
                        <BookOpen size={18} className="muted" />
                      </div>
                      <h3 style={{ fontSize: '1.02rem' }}>{c.title}</h3>
                      <p className="small subtle" style={{ minHeight: '2.6em', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                        {c.description || 'No description'}
                      </p>
                    </div>
                    <div className="card-footer row small subtle">
                      <Users size={15} /> {plural(c.enrolmentCount ?? 0, 'student')}
                    </div>
                  </button>
                ))}
              </div>
            </>
          );
        }}
      </Loading>
      <NewCourseModal
        open={open}
        onClose={() => setOpen(false)}
        onCreated={(c) => {
          setOpen(false);
          toast.success('Course created', `${c.code} is ready — enrol your students next.`);
          nav(`/teacher/courses/${c.id}`);
        }}
      />
    </>
  );
}
