// Public routes: /api/notifications/*
import express from 'express';
import { z, validate, schemas, requireAuth, notFound } from '@exam/common';

const toNote = (r) => ({
  id: r.id,
  type: r.type,
  title: r.title,
  body: r.body,
  data: r.data,
  read: r.read_at !== null,
  readAt: r.read_at,
  createdAt: r.created_at,
});

export function notificationRoutes({ db }) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/mine', validate({ query: z.object({ unread: z.enum(['true', 'false']).optional() }) }), async (req, res) => {
    const unreadOnly = req.valid.query.unread === 'true';
    const { rows } = await db.query(
      `SELECT * FROM notifications WHERE user_id = $1 ${unreadOnly ? 'AND read_at IS NULL' : ''}
       ORDER BY created_at DESC LIMIT 100`,
      [req.user.id],
    );
    const unread = await db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
    res.json({ notifications: rows.map(toNote), unreadCount: unread.rows[0].n });
  });

  router.post('/read-all', async (req, res) => {
    const { rowCount } = await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
    res.json({ marked: rowCount });
  });

  router.post('/:id/read', validate({ params: schemas.idParam() }), async (req, res) => {
    const { rows } = await db.query(
      'UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE id = $1 AND user_id = $2 RETURNING *',
      [req.valid.params.id, req.user.id],
    );
    if (!rows[0]) throw notFound('Notification not found');
    res.json({ notification: toNote(rows[0]) });
  });

  return router;
}
