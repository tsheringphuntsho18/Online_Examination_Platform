import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardList, Plus } from 'lucide-react';
import { get } from '../../api.js';
import { Button, Card, EmptyState, Loading, PageHeader, SearchInput, SkeletonCard, StatusBadge, fmtDate, useLoad } from '../../components/ui.jsx';

export default function Exams() {
  const nav = useNavigate();
  const state = useLoad(async () => {
    const [{ exams }, { courses }] = await Promise.all([get('/api/exams'), get('/api/courses')]);
    return { exams, courses };
  });
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');

  return (
    <>
      <PageHeader
        title="Exams"
        subtitle="Build exams from your question bank, publish them and schedule windows."
        actions={
          <Button variant="primary" icon={Plus} onClick={() => nav('/teacher/exams/new')}>
            New exam
          </Button>
        }
      />
      <Loading state={state} skeleton={<SkeletonCard lines={5} />}>
        {({ exams, courses }) => {
          const code = (id) => courses.find((c) => c.id === id)?.code ?? '—';
          const shown = exams.filter((e) => (status === 'all' || e.status === status) && `${e.title} ${code(e.courseId)}`.toLowerCase().includes(q.toLowerCase()));
          if (!exams.length)
            return (
              <Card>
                <EmptyState icon={ClipboardList} title="No exams yet" action={<Button variant="primary" icon={Plus} onClick={() => nav('/teacher/exams/new')}>Create an exam</Button>}>
                  Pick questions, set a duration and a pass mark, then publish and schedule a window.
                </EmptyState>
              </Card>
            );
          return (
            <Card bodyClass={null}>
              <div className="card-header">
                <div className="row tight grow">
                  {['all', 'draft', 'published'].map((s) => (
                    <button key={s} className="chip" aria-pressed={status === s} onClick={() => setStatus(s)}>
                      {s === 'all' ? 'All' : s[0].toUpperCase() + s.slice(1)}
                      <span className="count">{s === 'all' ? exams.length : exams.filter((e) => e.status === s).length}</span>
                    </button>
                  ))}
                </div>
                <SearchInput value={q} onChange={setQ} placeholder="Search exams" />
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Exam</th>
                      <th>Course</th>
                      <th className="num">Questions</th>
                      <th className="num">Marks</th>
                      <th className="num">Duration</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((e) => (
                      <tr key={e.id} className="clickable" onClick={() => nav(`/teacher/exams/${e.id}`)}>
                        <td>
                          <div className="strong">{e.title}</div>
                          <div className="xs muted">Created {fmtDate(e.createdAt)}</div>
                        </td>
                        <td>
                          <span className="badge info">{code(e.courseId)}</span>
                        </td>
                        <td className="num">{e.questionCount}</td>
                        <td className="num">{e.totalMarks}</td>
                        <td className="num">{e.durationMinutes} min</td>
                        <td>
                          <StatusBadge status={e.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {shown.length === 0 && <EmptyState title="No matching exams" />}
              </div>
            </Card>
          );
        }}
      </Loading>
    </>
  );
}
