// Public routes, reached via the gateway at /api/users/*.
import express from 'express';
import { z, validate, schemas, requireAuth, requireRole, notFound, badRequest, ROLES } from '@exam/common';
import { toUser } from './model.js';

export function userRoutes({ db, audit, metrics }) {
  const router = express.Router();
  const roleChanges = metrics.counter({ name: 'user_role_changes_total', help: 'Role changes', labelNames: ['to'] });

  router.get('/me', requireAuth, async (req, res) => {
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0]) throw notFound('User not found');
    res.json({ user: toUser(rows[0]) });
  });

  router.patch(
    '/me',
    requireAuth,
    validate({ body: z.object({ fullName: z.string().trim().min(1).max(120) }) }),
    async (req, res) => {
      const { rows } = await db.query('UPDATE users SET full_name = $1, updated_at = now() WHERE id = $2 RETURNING *', [
        req.valid.body.fullName,
        req.user.id,
      ]);
      if (!rows[0]) throw notFound('User not found');
      audit('update_profile', 'user', req.user.id);
      res.json({ user: toUser(rows[0]) });
    },
  );

  router.get(
    '/',
    requireRole('teacher'),
    validate({
      query: schemas.pagination.extend({
        role: z.enum(ROLES).optional(),
        search: z.string().trim().max(100).optional(),
      }),
    }),
    async (req, res) => {
      const { role, search, limit, offset } = req.valid.query;
      const where = [];
      const params = [];
      if (role) {
        params.push(role);
        where.push(`role = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        where.push(`(email ILIKE $${params.length} OR full_name ILIKE $${params.length})`);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = await db.query(`SELECT count(*)::int AS n FROM users ${clause}`, params);
      params.push(limit, offset);
      const { rows } = await db.query(
        `SELECT * FROM users ${clause} ORDER BY role, full_name LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      res.json({ users: rows.map(toUser), total: total.rows[0].n, limit, offset });
    },
  );

  router.get('/:id', requireRole('teacher'), validate({ params: schemas.idParam() }), async (req, res) => {
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [req.valid.params.id]);
    if (!rows[0]) throw notFound('User not found');
    res.json({ user: toUser(rows[0]) });
  });

  const adminUpdate = (field, schema, metricFn) => [
    requireRole('admin'),
    validate({ params: schemas.idParam(), body: z.object({ [field]: schema }) }),
    async (req, res) => {
      const { id } = req.valid.params;
      if (id === req.user.id) throw badRequest(`You cannot change your own ${field}`);
      const value = req.valid.body[field];
      const { rows } = await db.query(`UPDATE users SET ${field} = $1, updated_at = now() WHERE id = $2 RETURNING *`, [
        value,
        id,
      ]);
      if (!rows[0]) throw notFound('User not found');
      metricFn?.(value);
      audit(`change_${field}`, 'user', id, { [field]: value });
      res.json({ user: toUser(rows[0]) });
    },
  ];

  router.patch('/:id/role', ...adminUpdate('role', z.enum(ROLES), (v) => roleChanges.inc({ to: v })));
  router.patch('/:id/status', ...adminUpdate('status', z.enum(['active', 'disabled'])));

  return router;
}
