import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CalendarClock, Eye, EyeOff, GraduationCap, Lock, Mail, ShieldCheck, Timer, User } from 'lucide-react';
import { useAuth, homeFor } from '../auth.jsx';
import { Button, ErrorBox, Field, useAction } from '../components/ui.jsx';
import { domainHint, emailAllowed, useEmailDomains } from '../lib/emailPolicy.js';

const DEMO = [
  ['Student', 'student01@rub.edu.bt', 'Student#123'],
  ['Teacher', 'teacher1@rub.edu.bt', 'Teacher#123'],
  ['Admin', 'admin@rub.edu.bt', 'Admin#12345'],
];

function Hero() {
  return (
    <aside className="auth-hero">
      <div className="brand" style={{ padding: 0 }}>
        <span className="brand-mark">
          <GraduationCap aria-hidden />
        </span>
        ExamPlatform
      </div>
      <div>
        <h1>Fair, reliable online exams — even at peak load.</h1>
        <p className="lead">Timed attempts with continuous autosave, automatic and manual grading, and results your students can trust.</p>
        <div className="stack" style={{ marginTop: '2.25rem', maxWidth: 420 }}>
          {[
            [Timer, 'Server-side timing', 'Every second is enforced by the server. Refreshes never reset the clock.'],
            [ShieldCheck, 'Never lose an answer', 'Answers save as you type and survive crashes and restarts.'],
            [CalendarClock, 'From schedule to result', 'Schedule windows, grade, publish — students are notified.'],
          ].map(([Icon, t, d]) => (
            <div className="feature" key={t}>
              <div className="feature-icon">
                <Icon aria-hidden />
              </div>
              <div>
                <strong>{t}</strong>
                <span>{d}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="xs" style={{ color: '#64748b' }}>
        DSO202 · College of Science and Technology
      </p>
    </aside>
  );
}

function PasswordInput({ value, onChange, id, autoComplete, minLength }) {
  const [show, setShow] = useState(false);
  return (
    <div className="input-icon">
      <Lock aria-hidden />
      <input
        id={id}
        className="input"
        type={show ? 'text' : 'password'}
        required
        minLength={minLength}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ paddingRight: '2.5rem' }}
      />
      <button type="button" className="icon-btn" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>
        {show ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </button>
    </div>
  );
}

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const { busy, error, run } = useAction();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const user = await login(form.email, form.password);
      nav(loc.state?.from || homeFor(user.role), { replace: true });
    });
  };

  return (
    <div className="auth-shell">
      <Hero />
      <main className="auth-panel">
        <form className="auth-form" onSubmit={submit}>
          <div>
            <h2>Welcome back</h2>
            <p className="subtle" style={{ marginTop: 6 }}>
              Log in to see your exams and results.
            </p>
          </div>
          <Field label="Email" htmlFor="email">
            <div className="input-icon">
              <Mail aria-hidden />
              <input id="email" className="input" type="email" required autoComplete="username" autoFocus placeholder="you@rub.edu.bt" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
          </Field>
          <Field label="Password" htmlFor="password">
            <PasswordInput id="password" autoComplete="current-password" value={form.password} onChange={(v) => setForm({ ...form, password: v })} />
          </Field>
          <ErrorBox error={error} />
          <Button variant="primary" size="lg" className="block" loading={busy}>
            Log in
          </Button>
          <p className="small subtle center">
            New student? <Link to="/register">Create an account</Link>
          </p>
          <hr className="divider" />
          <div className="stack tight">
            <span className="xs muted">Demo accounts (after `make seed`) — click to fill</span>
            <div className="demo-accounts">
              {DEMO.map(([role, email, password]) => (
                <button type="button" key={role} onClick={() => setForm({ email, password })}>
                  <strong>{role}</strong>
                  <small className="truncate" style={{ maxWidth: '100%' }}>
                    {email}
                  </small>
                </button>
              ))}
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}

export function Register() {
  const { register } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ fullName: '', email: '', password: '' });
  const { busy, error, run } = useAction();
  const domains = useEmailDomains();
  const [touched, setTouched] = useState(false);
  const domainOk = emailAllowed(form.email, domains);
  const strength = [/.{8,}/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(form.password)).length;

  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (!domainOk) return;
    run(async () => {
      const user = await register(form);
      nav(homeFor(user.role), { replace: true });
    });
  };

  return (
    <div className="auth-shell">
      <Hero />
      <main className="auth-panel">
        <form className="auth-form" onSubmit={submit}>
          <div>
            <h2>Create your account</h2>
            <p className="subtle" style={{ marginTop: 6 }}>
              Student accounts only — teachers are added by an administrator.
            </p>
          </div>
          <Field label="Full name" htmlFor="name">
            <div className="input-icon">
              <User aria-hidden />
              <input id="name" className="input" required autoComplete="name" autoFocus value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
            </div>
          </Field>
          <Field
            label="RUB email"
            htmlFor="email"
            hint={domainHint(domains)}
            error={touched && !domainOk ? `${domainHint(domains)} — other email providers can't register.` : undefined}
          >
            <div className="input-icon">
              <Mail aria-hidden />
              <input
                id="email"
                className="input"
                type="email"
                required
                autoComplete="email"
                placeholder={domains[0] ? `studentid.cst@${domains[0]}` : 'you@example.com'}
                aria-invalid={touched && !domainOk}
                value={form.email}
                onBlur={() => setTouched(true)}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
          </Field>
          <Field label="Password" htmlFor="password" hint="At least 8 characters. Mixing cases, numbers and symbols makes it stronger.">
            <PasswordInput id="password" autoComplete="new-password" minLength={8} value={form.password} onChange={(v) => setForm({ ...form, password: v })} />
            <div className="row tight" aria-hidden>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className={`progress grow ${strength >= 3 ? 'success' : strength >= 2 ? 'warning' : 'danger'}`} style={{ height: 4 }}>
                  <span style={{ width: i < strength ? '100%' : 0 }} />
                </div>
              ))}
            </div>
          </Field>
          <ErrorBox error={error} />
          <Button variant="primary" size="lg" className="block" loading={busy}>
            Create account
          </Button>
          <p className="small subtle center">
            Already registered? <Link to="/login">Log in</Link>
          </p>
        </form>
      </main>
    </div>
  );
}
