import { useState } from 'react';
import { Activity, AlertTriangle, Award, ChartColumn, ClipboardList, Send } from 'lucide-react';
import { get } from '../../api.js';
import { Card, EmptyState, Loading, PageHeader, Progress, SkeletonCard, Stat, pct, useLoad } from '../../components/ui.jsx';
import { BarList } from '../../components/charts.jsx';

function ExamStats({ examId, title }) {
  const state = useLoad(() => get(`/api/analytics/exams/${examId}/stats`), [examId]);
  return (
    <Card title={title} icon={ChartColumn}>
      <Loading state={state}>
        {({ stats: s }) => (
          <div className="stack loose">
            <div className="grid-stats">
              {[
                ['Submissions', s.submissions, `${s.autoSubmitted} at deadline`],
                ['Graded', s.graded],
                ['Average', s.avg ?? '–', s.maxScore ? `of ${s.maxScore}` : ''],
                ['Min / max', `${s.min ?? '–'} / ${s.max ?? '–'}`],
                ['Pass rate', pct(s.passRate)],
                ['Flagged', s.flaggedAttempts],
              ].map(([k, v, h]) => (
                <div key={k}>
                  <div className="stat-label">{k}</div>
                  <div className="strong num" style={{ fontSize: '1.25rem' }}>{v}</div>
                  {h && <div className="stat-hint">{h}</div>}
                </div>
              ))}
            </div>
            <div className="stack tight">
              <h3>Question difficulty — average score, hardest first</h3>
              {s.questions.length === 0 ? (
                <p className="small muted">No graded answers yet.</p>
              ) : (
                <BarList
                  valueLabel="Average score"
                  data={[...s.questions].sort((a, b) => a.avgPercent - b.avgPercent).map((q, i) => ({ key: q.questionId, label: `Question ${q.questionId.slice(0, 8)} (#${i + 1} hardest)`, value: q.avgPercent, hint: `difficulty ${q.difficulty}, ${q.answers} answers` }))}
                />
              )}
            </div>
          </div>
        )}
      </Loading>
    </Card>
  );
}

export default function Analytics() {
  const overview = useLoad(() => get('/api/analytics/overview'));
  const exams = useLoad(() => get('/api/analytics/exams'));
  const [selected, setSelected] = useState(null);

  return (
    <>
      <PageHeader title="Analytics" subtitle="Platform activity and exam performance, built from events emitted by every service." />
      <Loading state={overview} skeleton={<div className="grid-stats"><SkeletonCard /><SkeletonCard /><SkeletonCard /></div>}>
        {({ overview: o }) => (
          <>
            <div className="grid-stats">
              <Stat icon={ClipboardList} label="Exams taken" value={o.examsTaken} />
              <Stat icon={Send} tone="violet" label="Submissions" value={o.submissions} />
              <Stat icon={Award} tone="success" label="Graded results" value={o.gradedResults} hint={`${o.publishedResults} published`} />
              <Stat icon={AlertTriangle} tone="danger" label="Flagged attempts" value={o.flaggedAttempts} />
              <Stat icon={Activity} tone="warning" label="Audit events (24h)" value={o.auditEvents24h} hint={`${o.auditEvents} total`} />
            </div>
            <div className="grid-2">
              <Card title="Exam performance" icon={ClipboardList} bodyClass={null}>
                <Loading state={exams}>
                  {({ exams: list }) =>
                    list.length === 0 ? (
                      <EmptyState icon={ChartColumn} title="No graded attempts yet" />
                    ) : (
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Exam</th>
                              <th className="num">Graded</th>
                              <th>Average</th>
                              <th className="num">Pass rate</th>
                            </tr>
                          </thead>
                          <tbody>
                            {list.map((e) => (
                              <tr key={e.examId} className="clickable" onClick={() => setSelected(e)} style={selected?.examId === e.examId ? { background: 'var(--primary-soft)' } : undefined}>
                                <td className="strong">{e.examTitle}</td>
                                <td className="num">{e.graded}</td>
                                <td style={{ minWidth: 140 }}>
                                  <div className="row nowrap">
                                    <Progress value={e.avgPercent ?? 0} label="Average" />
                                    <span className="xs num">{pct(e.avgPercent)}</span>
                                  </div>
                                </td>
                                <td className="num">{pct(e.passRate)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  }
                </Loading>
              </Card>
              <Card title="Audit events by service" icon={Activity}>
                {o.auditByService.length === 0 ? (
                  <EmptyState title="No audit events yet" />
                ) : (
                  <BarList
                    valueLabel="Events"
                    max={Math.max(...o.auditByService.map((s) => s.n))}
                    format={(v) => String(v)}
                    data={o.auditByService.map((s) => ({ key: s.service, label: s.service.replace(/-service$/, ''), value: s.n }))}
                  />
                )}
              </Card>
            </div>
          </>
        )}
      </Loading>
      {selected ? (
        <ExamStats examId={selected.examId} title={selected.examTitle} />
      ) : (
        exams.data?.exams.length > 0 && <p className="small muted center">Select an exam above to see its statistics.</p>
      )}
    </>
  );
}
