import express from 'express';
import bcrypt from 'bcrypt';
import { z, validate, requireAuth, requireRole, withSpan, AppError, badRequest, ROLES } from '@exam/common';

const email = z.email().max(254);
const password = z.string().min(8).max(128);

export function authRoutes({ db, tokens, accounts, users, audit, logger, metrics, config, emailPolicy }) {
  const router = express.Router();

  // Public: lets the UI show which email domains can register.
  router.get('/config', (_req, res) => {
    res.json({ allowedEmailDomains: emailPolicy.domains });
  });

  const logins = metrics.counter({ name: 'logins_total', help: 'Login attempts', labelNames: ['result'] });
  const registrations = metrics.counter({ name: 'registrations_total', help: 'Accounts created', labelNames: ['role'] });
  const refreshes = metrics.counter({ name: 'token_refreshes_total', help: 'Refresh attempts', labelNames: ['result'] });
  const resets = metrics.counter({ name: 'password_resets_total', help: 'Password reset steps', labelNames: ['stage'] });

  // Compare against a dummy hash for unknown emails so response time doesn't reveal which emails exist.
  const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', config.BCRYPT_ROUNDS);

  const getActiveUser = async (userId) => {
    const { user } = await users.get(`/internal/users/${userId}`);
    if (user.status !== 'active') throw new AppError(403, 'ACCOUNT_DISABLED', 'This account is disabled');
    return user;
  };

  router.post(
    '/register',
    validate({ body: z.object({ email, password, fullName: z.string().trim().min(1).max(120) }) }),
    async (req, res) => {
      const user = await accounts.create({ ...req.valid.body, role: 'student' });
      registrations.inc({ role: 'student' });
      const pair = await tokens.issue(user);
      audit('register', 'user', user.id, { actorId: user.id, actorRole: user.role, role: user.role });
      res.status(201).json({ user, ...pair });
    },
  );

  router.post('/login', validate({ body: z.object({ email, password: z.string().min(1).max(128) }) }), async (req, res) => {
    const result = await withSpan('auth.login', async (span) => {
      const normalized = req.valid.body.email.trim().toLowerCase();
      const { rows } = await db.query('SELECT user_id, password_hash FROM credentials WHERE email = $1', [normalized]);
      const ok = await withSpan('bcrypt.compare', () =>
        bcrypt.compare(req.valid.body.password, rows[0]?.password_hash ?? DUMMY_HASH),
      );
      if (!rows[0] || !ok) {
        logins.inc({ result: 'invalid_credentials' });
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
      }
      span.setAttribute('enduser.id', rows[0].user_id);
      let user;
      try {
        user = await getActiveUser(rows[0].user_id);
      } catch (err) {
        if (err.code === 'ACCOUNT_DISABLED') logins.inc({ result: 'disabled' });
        throw err;
      }
      return { user, ...(await tokens.issue(user)) };
    });
    logins.inc({ result: 'success' });
    audit('login', 'user', result.user.id, { actorId: result.user.id, actorRole: result.user.role });
    res.json(result);
  });

  router.post('/refresh', validate({ body: z.object({ refreshToken: z.string().min(10).max(200) }) }), async (req, res) => {
    const userId = await tokens.consumeRefresh(req.valid.body.refreshToken);
    if (!userId) {
      refreshes.inc({ result: 'invalid' });
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
    }
    const user = await getActiveUser(userId); // picks up role changes
    refreshes.inc({ result: 'ok' });
    res.json({ user, ...(await tokens.issue(user)) });
  });

  router.post(
    '/logout',
    requireAuth,
    validate({ body: z.object({ refreshToken: z.string().min(10).max(200).optional() }) }),
    async (req, res) => {
      if (req.valid.body.refreshToken) await tokens.consumeRefresh(req.valid.body.refreshToken);
      audit('logout', 'user', req.user.id);
      res.status(204).end();
    },
  );

  router.post('/password-reset/request', validate({ body: z.object({ email }) }), async (req, res) => {
    const normalized = req.valid.body.email.trim().toLowerCase();
    const { rows } = await db.query('SELECT user_id FROM credentials WHERE email = $1', [normalized]);
    if (rows[0]) {
      const token = await tokens.createResetToken(rows[0].user_id);
      resets.inc({ stage: 'requested' });
      // Phase 1: no mail server — the token is logged instead of emailed.
      logger.warn({ email: normalized, reset_token: token }, 'password reset requested (token logged instead of emailed)');
      audit('password_reset_requested', 'user', rows[0].user_id, { actorId: rows[0].user_id });
    }
    res.status(202).json({ status: 'accepted' }); // same answer whether or not the email exists
  });

  router.post(
    '/password-reset/confirm',
    validate({ body: z.object({ token: z.string().min(10).max(200), newPassword: password }) }),
    async (req, res) => {
      const userId = await tokens.consumeResetToken(req.valid.body.token);
      if (!userId) throw badRequest('Reset token is invalid or expired');
      const hash = await bcrypt.hash(req.valid.body.newPassword, config.BCRYPT_ROUNDS);
      await db.query('UPDATE credentials SET password_hash = $1, updated_at = now() WHERE user_id = $2', [hash, userId]);
      const revoked = await tokens.revokeAll(userId);
      resets.inc({ stage: 'completed' });
      audit('password_reset', 'user', userId, { actorId: userId, revokedSessions: revoked });
      res.status(204).end();
    },
  );

  router.get('/me', requireAuth, async (req, res) => {
    const { user } = await users.get(`/internal/users/${req.user.id}`);
    res.json({ user });
  });

  // Admin-only account creation (teachers, admins, or students).
  router.post(
    '/users',
    requireRole('admin'),
    validate({
      body: z.object({ email, password, fullName: z.string().trim().min(1).max(120), role: z.enum(ROLES) }),
    }),
    async (req, res) => {
      const user = await accounts.create(req.valid.body);
      registrations.inc({ role: user.role });
      audit('create', 'user', user.id, { role: user.role });
      res.status(201).json({ user });
    },
  );

  return router;
}
