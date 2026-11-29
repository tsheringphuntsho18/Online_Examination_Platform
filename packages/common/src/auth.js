// Identity as set by the API Gateway (the only component that verifies JWTs).
// The gateway strips any client-supplied X-User-* headers before setting them.
import { forbidden, unauthorized } from './errors.js';

export const ROLES = ['student', 'teacher', 'admin'];

/** Populates req.user = { id, role } (or null) from X-User-Id / X-User-Role. Mounted globally. */
export function userFromHeaders(req, _res, next) {
  const id = req.get('x-user-id');
  const role = req.get('x-user-role');
  req.user = id && ROLES.includes(role) ? { id, role } : null;
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(unauthorized());
  next();
}

/** requireRole('teacher') / requireRole('teacher', 'student'). Admin passes every role check. */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (req.user.role !== 'admin' && !roles.includes(req.user.role)) {
      return next(forbidden(`Requires role: ${roles.join(' or ')}`));
    }
    next();
  };
}

/** Owner-or-admin check helper for handlers. */
export function assertOwner(req, ownerId, message = 'Not your resource') {
  if (req.user?.role === 'admin') return;
  if (!req.user || req.user.id !== ownerId) throw forbidden(message);
}
