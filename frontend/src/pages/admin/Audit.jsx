import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, ScrollText, X } from 'lucide-react';
import { get } from '../../api.js';
import { Badge, Button, Card, EmptyState, Loading, PageHeader, SkeletonCard, fmtDate, fmtRelative, useLoad } from '../../components/ui.jsx';

const PAGE = 50;
const SERVICES = [
  'auth-service',
  'user-service',
  'course-service',
  'question-bank-service',
  'exam-management-service',
  'scheduling-service',
  'exam-session-service',
  'answer-submission-service',
  'manual-grading-service',
  'result-service',
];
const JAEGER = `${window.location.protocol}//${window.location.hostname}:16686`;

export default function Audit() {
  const [f, setF] = useState({ service: '', action: '', entity: '' });
  const [debounced, setDebounced] = useState(f);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(f), 300);
    return () => clearTimeout(t);
  }, [f]);
  const qs = new URLSearchParams({ limit: PAGE, offset, ...Object.fromEntries(Object.entries(debounced).filter(([, v]) => v)) }).toString();
  const state = useLoad(() => get(`/api/analytics/audit?${qs}`), [qs]);
  const set = (k, v) => {
    setOffset(0);
    setF({ ...f, [k]: v });
  };
  const active = Object.values(f).some(Boolean);

  return (
    <>
      <PageHeader title="Audit log" subtitle="Every important action from every service, with a link to its distributed trace." />
      <Card bodyClass={null}>
        <div className="card-header row">
          <select className="select" style={{ width: 220 }} value={f.service} onChange={(e) => set('service', e.target.value)} aria-label="Service">
            <option value="">All services</option>
            {SERVICES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <input className="input" style={{ width: 170 }} placeholder="Action (e.g. login)" value={f.action} onChange={(e) => set('action', e.target.value)} aria-label="Action" />
          <input className="input" style={{ width: 170 }} placeholder="Entity (e.g. exam)" value={f.entity} onChange={(e) => set('entity', e.target.value)} aria-label="Entity" />
          {active && (
            <Button variant="ghost" size="sm" icon={X} onClick={() => { setOffset(0); setF({ service: '', action: '', entity: '' }); }}>
              Clear
            </Button>
          )}
        </div>
        <Loading state={state} skeleton={<div className="card-body"><SkeletonCard lines={6} /></div>}>
          {({ entries, total }) =>
            entries.length === 0 ? (
              <EmptyState icon={ScrollText} title="No entries">
                {active ? 'Nothing matches these filters.' : 'Actions will appear as people use the platform.'}
              </EmptyState>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th style={{ width: 28 }} />
                        <th>When</th>
                        <th>Service</th>
                        <th>Action</th>
                        <th>Actor</th>
                        <th>Trace</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entries.map((e) => (
                        <Fragment key={e.id}>
                          <tr className="clickable" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>
                            <td>{open === e.id ? <ChevronDown size={16} /> : <ChevronRight size={16} className="muted" />}</td>
                            <td className="small" title={fmtDate(e.occurredAt)}>
                              {fmtRelative(e.occurredAt)}
                            </td>
                            <td>
                              <Badge>{e.service.replace(/-service$/, '')}</Badge>
                            </td>
                            <td>
                              <span className="strong">{e.action}</span> <span className="muted small">{e.entity}</span>
                            </td>
                            <td>
                              {e.actorRole ? <Badge tone="info">{e.actorRole}</Badge> : <span className="muted">system</span>}{' '}
                              <span className="mono muted">{e.actorId?.slice(0, 8)}</span>
                            </td>
                            <td onClick={(ev) => ev.stopPropagation()}>
                              {e.traceId ? (
                                <a href={`${JAEGER}/trace/${e.traceId}`} target="_blank" rel="noreferrer" className="row tight nowrap small">
                                  <span className="mono">{e.traceId.slice(0, 8)}</span>
                                  <ExternalLink size={13} />
                                </a>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                          {open === e.id && (
                            <tr>
                              <td />
                              <td colSpan={5}>
                                <div className="grid-2 small" style={{ gap: '0.75rem' }}>
                                  <div className="stack tight">
                                    <span><span className="muted">Time:</span> {fmtDate(e.occurredAt)}</span>
                                    <span><span className="muted">Entity id:</span> <span className="mono">{e.entityId ?? '—'}</span></span>
                                    <span><span className="muted">Actor id:</span> <span className="mono">{e.actorId ?? '—'}</span></span>
                                    <span><span className="muted">Request id:</span> <span className="mono">{e.requestId ?? '—'}</span></span>
                                  </div>
                                  <pre className="json">{JSON.stringify(e.metadata, null, 2)}</pre>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="card-footer row between">
                  <span className="small muted">
                    {offset + 1}–{Math.min(offset + PAGE, total)} of {total} entries
                  </span>
                  <div className="row tight">
                    <Button size="sm" icon={ChevronLeft} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                      Newer
                    </Button>
                    <Button size="sm" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
                      Older <ChevronRight aria-hidden />
                    </Button>
                  </div>
                </div>
              </>
            )
          }
        </Loading>
      </Card>
    </>
  );
}
