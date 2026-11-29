import jwt from 'jsonwebtoken';

/** Verify a Bearer access token. Returns { id, role, email } or throws an { code } error. */
export function verifyAccessToken(header, { secret, issuer, audience }) {
  const m = /^Bearer\s+(.+)$/i.exec(header || '');
  if (!m) throw Object.assign(new Error('Missing bearer token'), { code: 'MISSING_TOKEN' });
  try {
    const claims = jwt.verify(m[1], secret, { algorithms: ['HS256'], issuer, audience });
    if (!claims.sub || !claims.role) throw new Error('incomplete claims');
    return { id: claims.sub, role: claims.role, email: claims.email };
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN';
    throw Object.assign(new Error(code === 'TOKEN_EXPIRED' ? 'Access token expired' : 'Invalid access token'), { code });
  }
}
