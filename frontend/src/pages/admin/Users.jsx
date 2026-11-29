import { useEffect, useState } from 'react';
import { GraduationCap, ShieldCheck, UserPlus, Users as UsersIcon, BookOpen } from 'lucide-react';
import { get, post, patch } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBox,
  Field,
  Loading,
  PageHeader,
  SearchInput,
  SkeletonCard,
  Stat,
  Switch,
  fmtDate,
  useAction,
  useLoad,
} from '../../components/ui.jsx';
import { Modal, useConfirm, useToast } from '../../components/feedback.jsx';
import { domainHint, emailAllowed, useEmailDomains } from '../../lib/emailPolicy.js';

const ROLES = ['student', 'teacher', 'admin'];
const ROLE_TONE = { student: 'info', teacher: 'violet', admin: 'warning' };

function CreateUserModal({ open, onClose, onCreated }) {
  const [form, setForm] = useState({ fullName: '', email: '', password: '', role: 'teacher' });
  const { busy, error, run } = useAction();
  const domains = useEmailDomains();
  const domainOk = emailAllowed(form.email, domains);
  return (
    <Modal
      open={open}
      onClose={onClose}
      icon={UserPlus}
      title="Create account"
      description="Share the initial password with the person securely; they can't change it yet in Phase 1."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="new-user" loading={busy}>
            Create account
          </Button>
        </>
      }
    >
      <form
        id="new-user"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!domainOk) return;
          run(async () => {
            const { user } = await post('/api/auth/users', form);
            setForm({ fullName: '', email: '', password: '', role: form.role });
            onCreated(user);
          });
        }}
      >
        <div className="form-grid">
          <Field label="Full name" htmlFor="u-name">
            <input id="u-name" className="input" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          </Field>
          <Field label="Email" htmlFor="u-email" hint={domainHint(domains)} error={form.email && !domainOk ? domainHint(domains) : undefined}>
            <input id="u-email" className="input" type="email" required aria-invalid={!domainOk} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
        </div>
        <div className="form-grid">
          <Field label="Initial password" hint="At least 8 characters" htmlFor="u-pw">
            <input id="u-pw" className="input" type="text" minLength={8} required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
          <Field label="Role" htmlFor="u-role">
            <select id="u-role" className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r[0].toUpperCase() + r.slice(1)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ErrorBox error={error} />
      </form>
    </Modal>
  );
}

export default function Users() {
  const { user: me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [role, setRole] = useState('');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  const counts = useLoad(async () => {
    const [s, t, a] = await Promise.all(ROLES.map((r) => get(`/api/users?role=${r}&limit=1`)));
    return { student: s.total, teacher: t.total, admin: a.total };
  });
  const state = useLoad(
    () => get(`/api/users?limit=200${role ? `&role=${role}` : ''}${debounced ? `&search=${encodeURIComponent(debounced)}` : ''}`),
    [role, debounced],
  );

  const changeRole = async (u, next) => {
    const ok = await confirm({ title: `Make ${u.fullName} ${next === 'admin' ? 'an' : 'a'} ${next}?`, message: 'The new role applies from their next login or token refresh.', confirmLabel: 'Change role', tone: next === 'admin' ? 'danger' : undefined });
    if (!ok) return;
    try {
      await patch(`/api/users/${u.id}/role`, { role: next });
      toast.success('Role updated', `${u.fullName} is now ${next}.`);
      state.reload();
      counts.reload();
    } catch (e) {
      toast.error('Could not change role', e.message);
    }
  };
  const toggleStatus = async (u) => {
    const disabling = u.status === 'active';
    if (disabling) {
      const ok = await confirm({ title: `Disable ${u.fullName}?`, message: 'They will not be able to log in. Existing data is kept and you can re-enable them later.', confirmLabel: 'Disable', tone: 'danger' });
      if (!ok) return;
    }
    try {
      await patch(`/api/users/${u.id}/status`, { status: disabling ? 'disabled' : 'active' });
      toast.success(disabling ? 'Account disabled' : 'Account enabled');
      state.reload();
    } catch (e) {
      toast.error('Could not update', e.message);
    }
  };

  const c = counts.data;
  return (
    <>
      <PageHeader
        title="Users & roles"
        subtitle="Everyone with access to the platform."
        actions={
          <Button variant="primary" icon={UserPlus} onClick={() => setCreateOpen(true)}>
            Create account
          </Button>
        }
      />
      <div className="grid-stats">
        <Stat icon={UsersIcon} label="Total users" value={c ? c.student + c.teacher + c.admin : '–'} />
        <Stat icon={GraduationCap} label="Students" value={c?.student ?? '–'} />
        <Stat icon={BookOpen} tone="violet" label="Teachers" value={c?.teacher ?? '–'} />
        <Stat icon={ShieldCheck} tone="warning" label="Admins" value={c?.admin ?? '–'} />
      </div>
      <Card bodyClass={null}>
        <div className="card-header">
          <div className="row tight grow">
            {[['', 'All'], ...ROLES.map((r) => [r, r[0].toUpperCase() + r.slice(1) + 's'])].map(([v, l]) => (
              <button key={v} className="chip" aria-pressed={role === v} onClick={() => setRole(v)}>
                {l}
              </button>
            ))}
          </div>
          <SearchInput value={search} onChange={setSearch} placeholder="Search name or email" />
        </div>
        <Loading state={state} skeleton={<div className="card-body"><SkeletonCard lines={5} /></div>}>
          {({ users }) =>
            users.length === 0 ? (
              <EmptyState icon={UsersIcon} title="No users match" />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th>Joined</th>
                      <th>Active</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div className="row nowrap">
                            <Avatar name={u.fullName} />
                            <div>
                              <div className="strong">
                                {u.fullName} {u.id === me.id && <Badge>You</Badge>}
                              </div>
                              <div className="xs muted">{u.email}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          {u.id === me.id ? (
                            <Badge tone={ROLE_TONE[u.role]}>{u.role}</Badge>
                          ) : (
                            <select className="select" style={{ width: 130, minHeight: 32, padding: '0.25rem 0.5rem' }} value={u.role} onChange={(e) => changeRole(u, e.target.value)} aria-label={`Role of ${u.fullName}`}>
                              {ROLES.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="small muted">{fmtDate(u.createdAt)}</td>
                        <td>
                          <div className="row tight nowrap">
                            <Switch checked={u.status === 'active'} disabled={u.id === me.id} onChange={() => toggleStatus(u)} label={`${u.fullName} active`} />
                            {u.status === 'disabled' && <Badge tone="danger">Disabled</Badge>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Loading>
      </Card>
      <CreateUserModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(u) => {
          setCreateOpen(false);
          toast.success('Account created', `${u.fullName} (${u.role}) can now log in.`);
          state.reload();
          counts.reload();
        }}
      />
    </>
  );
}
