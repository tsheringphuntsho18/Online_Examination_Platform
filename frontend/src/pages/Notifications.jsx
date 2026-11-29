import { useState } from 'react';
import { BellOff, CheckCheck } from 'lucide-react';
import { get, post } from '../api.js';
import { Button, Card, EmptyState, Loading, PageHeader, Segmented, fmtDay, fmtRelative, useLoad } from '../components/ui.jsx';
import { notificationIcon } from '../components/notify.jsx';
import { useToast } from '../components/feedback.jsx';

export function NotificationList({ limit, compact = false }) {
  const state = useLoad(() => get('/api/notifications/mine'));
  const toast = useToast();

  const read = async (n) => {
    if (n.read) return;
    await post(`/api/notifications/${n.id}/read`);
    state.reload();
  };

  return (
    <Loading state={state}>
      {({ notifications }) => {
        const list = notifications.slice(0, limit ?? 100);
        if (!list.length) return <EmptyState icon={BellOff} title="You're all caught up">New notifications about exams and results will appear here.</EmptyState>;
        // group by day
        const groups = [];
        for (const n of list) {
          const day = fmtDay(n.createdAt);
          if (!groups.length || groups[groups.length - 1].day !== day) groups.push({ day, items: [] });
          groups[groups.length - 1].items.push(n);
        }
        return (
          <div className="list">
            {groups.map((g) => (
              <div key={g.day}>
                {!compact && <div className="menu-label" style={{ padding: '0.75rem 1.25rem 0.25rem' }}>{g.day}</div>}
                {g.items.map((n) => {
                  const [Icon, tone] = notificationIcon(n.type);
                  return (
                    <div
                      key={n.id}
                      className={`list-item ${n.read ? '' : 'clickable'}`}
                      onClick={() => read(n).catch((e) => toast.error('Could not update', e.message))}
                      style={{ opacity: n.read ? 0.7 : 1 }}
                    >
                      <div className={`list-icon ${tone}`}>
                        <Icon aria-hidden />
                      </div>
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className={`strong small ${compact ? 'clamp-2' : ''}`}>{n.title}</div>
                        {compact ? (
                          <div className="xs muted">{fmtRelative(n.createdAt)}</div>
                        ) : (
                          <div className="small subtle">{n.body}</div>
                        )}
                      </div>
                      {!compact && (
                        <span className="xs muted" title={n.createdAt}>
                          {fmtRelative(n.createdAt)}
                        </span>
                      )}
                      {!n.read && <span className="unread-dot" aria-label="unread" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        );
      }}
    </Loading>
  );
}

export default function Notifications() {
  const [filter, setFilter] = useState('all');
  const [key, setKey] = useState(0);
  const toast = useToast();
  const markAll = async () => {
    const r = await post('/api/notifications/read-all');
    toast.success('All caught up', `${r.marked} notification(s) marked as read.`);
    setKey((k) => k + 1);
  };
  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle="Exam schedules, grading requests and published results."
        actions={
          <>
            <Segmented
              label="Filter"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'unread', label: 'Unread' },
              ]}
            />
            <Button icon={CheckCheck} onClick={markAll}>
              Mark all read
            </Button>
          </>
        }
      />
      <Card bodyClass={null}>{filter === 'all' ? <NotificationList key={key} /> : <UnreadList key={`u${key}`} />}</Card>
    </>
  );
}

function UnreadList() {
  const state = useLoad(() => get('/api/notifications/mine?unread=true'));
  return (
    <Loading state={state}>
      {({ notifications }) =>
        notifications.length === 0 ? (
          <EmptyState icon={BellOff} title="No unread notifications" />
        ) : (
          <div className="list">
            {notifications.map((n) => {
              const [Icon, tone] = notificationIcon(n.type);
              return (
                <div key={n.id} className="list-item">
                  <div className={`list-icon ${tone}`}>
                    <Icon aria-hidden />
                  </div>
                  <div className="grow">
                    <div className="strong small">{n.title}</div>
                    <div className="small subtle">{n.body}</div>
                  </div>
                  <span className="xs muted">{fmtRelative(n.createdAt)}</span>
                </div>
              );
            })}
          </div>
        )
      }
    </Loading>
  );
}
