// Formatting helpers (all times are shown in the viewer's local time zone; the server stores UTC).

const dtf = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const df = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const tf = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export const fmtDate = (iso) => (iso ? dtf.format(new Date(iso)) : '—');
export const fmtDay = (iso) => (iso ? df.format(new Date(iso)) : '—');
export const fmtTime = (iso) => (iso ? tf.format(new Date(iso)) : '—');

/** "in 3 hours", "5 minutes ago" */
export function fmtRelative(iso, now = Date.now()) {
  if (!iso) return '—';
  const diff = (Date.parse(iso) - now) / 1000;
  const abs = Math.abs(diff);
  const units = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, sec] of units) if (abs >= sec) return rtf.format(Math.round(diff / sec), unit);
  return rtf.format(Math.round(diff), 'second');
}

/** 5400000 → "1h 30m", 90000 → "1m 30s" */
export function fmtDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

/** Exam clock "1:05:09" / "04:09" */
export function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${m}:${sec}` : `${m}:${sec}`;
}

export const pct = (v, digits = 0) => (v === null || v === undefined || Number.isNaN(v) ? '—' : `${Number(v).toFixed(digits)}%`);

export function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

const AVATAR_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#0891b2', '#059669', '#d97706', '#4f46e5', '#0d9488'];
export function avatarColor(seed = '') {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** <input type="datetime-local"> value ↔ ISO (UTC) */
export const toLocalInput = (d) => {
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16);
};
export const fromLocalInput = (v) => new Date(v).toISOString();
