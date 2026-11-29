// Service-to-service routes (never exposed by the gateway).
import express from 'express';
import { z, validate, schemas, notFound, conflict, ROLES } from '@exam/common';
import { toUser } from './model.js';

export function internalRoutes({ db, metrics }) {
  const router = express.Router();
  const created = metrics.counter({ name: 'users_created_total', help: 'User profiles created', labelNames: ['role'] });

  // Idempotent on id: auth-service may retry the same create.
  router.post(
    '/users',
    validate({
      body: z.object({
        id: z.uuid(),
        email: z.email(),
        fullName: z.string().trim().min(1).max(120),
        role: z.enum(ROLES),
      }),
    }),
    async (req, res) => {
      const { id, email, fullName, role } = req.valid.body;
      try {
        const { rows } = await db.query(
          `INSERT INTO users (id, email, full_name, role) VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO NOTHING RETURNING *`,
          [id, email.toLowerCase(), fullName, role],
        );
        if (rows[0]) {
          created.inc({ role });
          return res.status(201).json({ user: toUser(rows[0]) });
        }
        const existing = await db.query('SELECT * FROM users WHERE id = $1', [id]);
        return res.status(200).json({ user: toUser(existing.rows[0]) });
      } catch (err) {
        if (err.code === '23505') throw conflict('Email already exists', undefined, 'EMAIL_TAKEN');
        throw err;
      }
    },
  );

  router.get('/users/:id', validate({ params: schemas.idParam() }), async (req, res) => {
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [req.valid.params.id]);
    if (!rows[0]) throw notFound('User not found');
    res.json({ user: toUser(rows[0]) });
  });

  router.post('/users/batch', validate({ body: z.object({ ids: z.array(z.uuid()).max(1000) }) }), async (req, res) => {
    const { rows } = await db.query('SELECT * FROM users WHERE id = ANY($1::uuid[])', [req.valid.body.ids]);
    res.json({ users: rows.map(toUser) });
  });

  return router;
}
