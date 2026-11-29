// UI primitives shared by every page.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronRight, Inbox, Loader2, Search } from 'lucide-react';
import { avatarColor, initials } from '../lib/format.js';

export * from '../lib/format.js';

/** Load data on mount (and when deps change). Returns { data, error, loading, reload }. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(fn, deps);
  const reload = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      setState({ data: await load(), error: null, loading: false });
    } catch (error) {
      setState((s) => ({ data: s.data, error, loading: false }));
    }
  }, [load]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { ...state, reload };
}

/** Wrap an async action with busy/error state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

/** Re-render every `ms` (for countdowns / relative times). */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function Button({ variant = '', size = '', loading = false, icon: Icon, children, className = '', ...props }) {
  return (
    <button className={`btn ${variant} ${size} ${className}`} disabled={loading || props.disabled} {...props}>
      {loading ? <Loader2 className="spin" aria-hidden /> : Icon ? <Icon aria-hidden /> : null}
      {children}
    </button>
  );
}

export function IconButton({ icon: Icon, label, children, ...props }) {
  return (
    <button className="icon-btn" aria-label={label} title={label} {...props}>
      <Icon aria-hidden />
      {children}
    </button>
  );
}

export function Badge({ tone = '', dot = false, icon: Icon, children }) {
  return (
    <span className={`badge ${tone} ${dot ? 'dot' : ''}`}>
      {Icon && <Icon aria-hidden />}
      {children}
    </span>
  );
}

const STATUS = {
  draft: ['warning', 'Draft'],
  published: ['success', 'Published'],
  archived: ['', 'Archived'],
  open: ['success', 'Open now'],
  upcoming: ['info', 'Upcoming'],
  closed: ['', 'Closed'],
  grading: ['warning', 'Grading'],
  graded: ['info', 'Ready to publish'],
  active: ['success', 'Active'],
  disabled: ['danger', 'Disabled'],
  pending: ['warning', 'Pending'],
};
export function StatusBadge({ status }) {
  const [tone, label] = STATUS[status] || ['', status];
  return (
    <Badge tone={tone} dot>
      {label}
    </Badge>
  );
}

export const TYPE_LABEL = { mcq: 'Multiple choice', true_false: 'True / False', short_answer: 'Short answer' };
export function TypeBadge({ type }) {
  const tone = { mcq: 'info', true_false: 'violet', short_answer: 'warning' }[type] || '';
  return <Badge tone={tone}>{TYPE_LABEL[type] || type}</Badge>;
}

export function Avatar({ name, size = '' }) {
  return (
    <span className={`avatar ${size}`} style={{ '--avatar': avatarColor(name) }} aria-hidden>
      {initials(name)}
    </span>
  );
}

export function PageHeader({ title, subtitle, crumbs, actions }) {
  return (
    <header className="page-header">
      <div className="titles">
        {crumbs && (
          <nav className="crumbs" aria-label="Breadcrumb">
            {crumbs.map(([to, label], i) => (
              <span key={to || label} className="row tight nowrap">
                {i > 0 && <ChevronRight aria-hidden />}
                {to ? <Link to={to}>{label}</Link> : <span>{label}</span>}
              </span>
            ))}
          </nav>
        )}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}

export function Card({ title, icon: Icon, actions, children, footer, className = '', bodyClass = 'card-body', ...props }) {
  return (
    <section className={`card ${className}`} {...props}>
      {(title || actions) && (
        <div className="card-header">
          {Icon && <Icon size={18} className="muted" aria-hidden />}
          {title && <h2 className="grow">{title}</h2>}
          {actions}
        </div>
      )}
      {bodyClass === null ? children : <div className={bodyClass}>{children}</div>}
      {footer && <div className="card-footer">{footer}</div>}
    </section>
  );
}

export function Stat({ label, value, hint, icon: Icon, tone = '' }) {
  return (
    <div className="card stat">
      {Icon && (
        <div className={`stat-icon ${tone}`}>
          <Icon aria-hidden />
        </div>
      )}
      <div className="grow">
        <div className="stat-label">{label}</div>
        <div className="stat-value">{value}</div>
        {hint && <div className="stat-hint">{hint}</div>}
      </div>
    </div>
  );
}

export function Progress({ value, max = 100, tone = '', label }) {
  const w = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className={`progress ${tone}`} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
      <span style={{ width: `${w}%` }} />
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon aria-hidden />
      </div>
      {title && <h3>{title}</h3>}
      {children && <p>{children}</p>}
      {action && <div style={{ marginTop: '0.5rem' }}>{action}</div>}
    </div>
  );
}

export function Skeleton({ height = 16, width = '100%', style }) {
  return <div className="skeleton" style={{ height, width, ...style }} />;
}

export function SkeletonCard({ lines = 3, bare = false }) {
  return (
    <div className={`${bare ? '' : 'card '}card-body stack tight`} aria-busy="true" aria-label="Loading">
      <Skeleton height={18} width="40%" />
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} width={`${90 - i * 12}%`} />
      ))}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  const details = Array.isArray(error.details) ? error.details.map((d) => `${d.path}: ${d.message}`).join(' · ') : '';
  return (
    <div className="callout danger" role="alert">
      <AlertTriangle aria-hidden />
      <div className="grow">
        <div className="strong">{error.message}</div>
        {details && <div className="small subtle">{details}</div>}
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

/** Renders skeleton while first loading, an error with retry, or children(data). */
export function Loading({ state, children, skeleton }) {
  if (state.loading && !state.data) return skeleton ?? <SkeletonCard bare />;
  if (state.error && !state.data) return <ErrorBox error={state.error} onRetry={state.reload} />;
  return children(state.data);
}

export function Field({ label, hint, error, children, htmlFor }) {
  return (
    <div className="field">
      {label && (
        <label className="label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      {children}
      {error ? <div className="error-text">{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…', ...props }) {
  return (
    <div className="input-icon" style={{ minWidth: 220 }}>
      <Search aria-hidden />
      <input className="input" type="search" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} {...props} />
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(({ id, label, icon: Icon, count }) => (
        <button key={id} role="tab" className="tab" aria-selected={value === id} onClick={() => onChange(id)}>
          {Icon && <Icon aria-hidden />}
          {label}
          {count !== undefined && count !== null && <Badge tone={value === id ? 'info' : ''}>{count}</Badge>}
        </button>
      ))}
    </div>
  );
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(({ value: v, label: l, icon: Icon }) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
          {Icon && <Icon aria-hidden />}
          {l}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />;
}

/** SVG progress ring for a single headline score. */
export function ScoreRing({ value, max, passed }) {
  const r = 56;
  const c = 2 * Math.PI * r;
  const ratio = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div className={`ring ${passed === true ? 'pass' : passed === false ? 'fail' : ''}`} role="img" aria-label={`${value} out of ${max}`}>
      <svg viewBox="0 0 132 132">
        <circle className="track" cx="66" cy="66" r={r} fill="none" strokeWidth="11" />
        <circle className="value" cx="66" cy="66" r={r} fill="none" strokeWidth="11" strokeDasharray={c} strokeDashoffset={c * (1 - ratio)} />
      </svg>
      <div className="label">
        <div>
          <strong>{Math.round(ratio * 100)}%</strong>
          <br />
          <span>
            {value} / {max}
          </span>
        </div>
      </div>
    </div>
  );
}
