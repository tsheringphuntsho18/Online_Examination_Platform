// App shell: sidebar navigation (role-based), top bar with notifications, theme and user menu.
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { RELEASE } from '../version.js';
import {
  Bell,
  BookOpen,
  ChartColumn,
  ClipboardList,
  GraduationCap,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PenLine,
  ScrollText,
  Sun,
  Users,
} from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { get, post } from '../api.js';
import { getTheme, setTheme } from '../lib/theme.js';
import { Avatar, fmtRelative } from './ui.jsx';
import { notificationIcon } from './notify.jsx';

const NAV = {
  student: [{ items: [['/student', 'Dashboard', LayoutDashboard], ['/notifications', 'Notifications', Bell]] }],
  teacher: [
    {
      items: [
        ['/teacher', 'Dashboard', LayoutDashboard],
        ['/teacher/courses', 'Courses', BookOpen],
        ['/teacher/questions', 'Question bank', Library],
        ['/teacher/exams', 'Exams', ClipboardList],
        ['/teacher/grading', 'Grading', PenLine, 'grading'],
      ],
    },
  ],
  admin: [
    {
      title: 'Administration',
      items: [
        ['/admin', 'Users & roles', Users],
        ['/admin/analytics', 'Analytics', ChartColumn],
        ['/admin/audit', 'Audit log', ScrollText],
      ],
    },
    {
      title: 'Teaching',
      items: [
        ['/teacher', 'Teacher dashboard', LayoutDashboard],
        ['/teacher/courses', 'Courses', BookOpen],
        ['/teacher/questions', 'Question bank', Library],
        ['/teacher/exams', 'Exams', ClipboardList],
        ['/teacher/grading', 'Grading', PenLine, 'grading'],
      ],
    },
  ],
};

function useOutside(ref, onOutside) {
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && onOutside();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOutside]);
}

/** Poll a value while the tab is visible; `refreshEvent` (a window event name) forces an immediate refresh. */
function usePoll(fn, ms, deps = [], refreshEvent) {
  const [value, setValue] = useState(null);
  useEffect(() => {
    let alive = true;
    const tick = () => document.visibilityState === 'visible' && fn().then((v) => alive && setValue(v)).catch(() => {});
    tick();
    const t = setInterval(tick, ms);
    if (refreshEvent) window.addEventListener(refreshEvent, tick);
    return () => {
      alive = false;
      clearInterval(t);
      if (refreshEvent) window.removeEventListener(refreshEvent, tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [value, setValue];
}

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const nav = useNavigate();
  const loc = useLocation();
  const [data, setData] = usePoll(() => get('/api/notifications/mine'), 30000, [loc.pathname]);
  useOutside(ref, () => setOpen(false));
  const unread = data?.unreadCount ?? 0;

  const markAll = async () => {
    await post('/api/notifications/read-all');
    setData(await get('/api/notifications/mine'));
  };

  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button className="icon-btn" aria-label={`Notifications (${unread} unread)`} title="Notifications" onClick={() => setOpen(!open)}>
        <Bell aria-hidden />
        {unread > 0 && <span className="count-badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="popover" style={{ width: 360, padding: 0 }}>
          <div className="row between" style={{ padding: '0.75rem 1rem', borderBottom: '1px solid var(--border)' }}>
            <h3>Notifications</h3>
            {unread > 0 && (
              <button className="btn ghost sm" onClick={markAll}>
                Mark all read
              </button>
            )}
          </div>
          <div className="list" style={{ maxHeight: 360, overflowY: 'auto' }}>
            {(data?.notifications || []).slice(0, 6).map((n) => {
              const [Icon, tone] = notificationIcon(n.type);
              return (
                <div key={n.id} className="list-item" style={{ padding: '0.7rem 1rem', opacity: n.read ? 0.7 : 1 }}>
                  <div className={`list-icon ${tone}`}>
                    <Icon aria-hidden />
                  </div>
                  <div className="grow">
                    <div className="small strong">{n.title}</div>
                    <div className="xs muted">{fmtRelative(n.createdAt)}</div>
                  </div>
                  {!n.read && <span className="unread-dot" aria-label="unread" />}
                </div>
              );
            })}
            {data?.notifications?.length === 0 && <div className="empty small">You're all caught up.</div>}
          </div>
          <button
            className="menu-item"
            style={{ justifyContent: 'center', borderTop: '1px solid var(--border)', borderRadius: 0, padding: '0.7rem' }}
            onClick={() => {
              setOpen(false);
              nav('/notifications');
            }}
          >
            View all notifications
          </button>
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [theme, setThemeState] = useState(getTheme());
  const ref = useRef(null);
  useOutside(ref, () => setOpen(false));
  const choose = (t) => {
    setTheme(t);
    setThemeState(t);
  };
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button className="user-chip" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}>
        <Avatar name={user.fullName} />
        <span className="who">
          <span className="small strong">{user.fullName}</span>
          <small>{user.role}</small>
        </span>
      </button>
      {open && (
        <div className="popover" role="menu">
          <div style={{ padding: '0.6rem' }}>
            <div className="strong small">{user.fullName}</div>
            <div className="xs muted">{user.email}</div>
          </div>
          <hr className="divider" />
          <div className="menu-label">Theme</div>
          {[
            ['light', 'Light', Sun],
            ['dark', 'Dark', Moon],
            ['system', 'System', Monitor],
          ].map(([v, l, Icon]) => (
            <button key={v} className="menu-item" role="menuitemradio" aria-checked={theme === v} onClick={() => choose(v)}>
              <Icon aria-hidden /> {l} {theme === v && <span className="right badge info">on</span>}
            </button>
          ))}
          <hr className="divider" />
          <button className="menu-item" role="menuitem" onClick={logout}>
            <LogOut aria-hidden /> Log out
          </button>
        </div>
      )}
    </div>
  );
}

export function Shell({ children }) {
  const { user } = useAuth();
  const loc = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const isTeacher = user.role === 'teacher' || user.role === 'admin';
  const [pending] = usePoll(
    () => (isTeacher ? get('/api/manual-grading/items?status=pending').then((d) => d.items.length) : Promise.resolve(0)),
    60000,
    [loc.pathname, isTeacher],
    'exam:grading-changed', // fired by the grading page after every saved grade
  );
  useEffect(() => setMenuOpen(false), [loc.pathname]);

  return (
    <div className="app">
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`} aria-label="Main navigation">
        <Link to="/" className="brand" style={{ textDecoration: 'none' }}>
          <span className="brand-mark">
            <GraduationCap aria-hidden />
          </span>
          <span>
            ExamPlatform
            <small>CST · Online exams</small>
          </span>
        </Link>
        {(NAV[user.role] || []).map((section, i) => (
          <div key={section.title || i}>
            {section.title && <div className="nav-section">{section.title}</div>}
            {section.items.map(([to, label, Icon, countKey]) => (
              <NavLink key={to + label} to={to} end className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                <Icon aria-hidden />
                {label}
                {countKey === 'grading' && pending > 0 && <span className="nav-count">{pending}</span>}
              </NavLink>
            ))}
          </div>
        ))}
        <div className="sidebar-foot">
          DSO202 · Online Examination Platform
          <span className="release-tag" title="Release label (frontend/src/version.js)">{RELEASE}</span>
        </div>
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-toggle" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
            <Menu aria-hidden />
          </button>
          <div className="grow" />
          <NotificationBell />
          <UserMenu />
        </header>
        <main className="page" id="main">
          {children}
        </main>
      </div>
    </div>
  );
}
