// Access tokens: short-lived HS256 JWTs (verified by the gateway).
// Refresh tokens: opaque random strings; only their SHA-256 is stored in Redis (rotation on use).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const refreshKey = (hash) => `auth:refresh:${hash}`;
const userSetKey = (userId) => `auth:user-refresh:${userId}`;
const resetKey = (hash) => `auth:reset:${hash}`;

export function createTokenService({ config, redis }) {
  return {
    async issue(user) {
      const accessToken = jwt.sign({ role: user.role, email: user.email }, config.JWT_SECRET, {
        algorithm: 'HS256',
        subject: user.id,
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
        expiresIn: config.JWT_ACCESS_TTL_SECONDS,
        jwtid: randomUUID(),
      });
      const refreshToken = randomBytes(32).toString('base64url');
      const hash = sha256(refreshToken);
      const ttl = config.REFRESH_TOKEN_TTL_SECONDS;
      await redis
        .multi()
        .set(refreshKey(hash), user.id, 'EX', ttl)
        .sadd(userSetKey(user.id), hash)
        .expire(userSetKey(user.id), ttl)
        .exec();
      return { accessToken, refreshToken, tokenType: 'Bearer', expiresIn: config.JWT_ACCESS_TTL_SECONDS };
    },

    /** Atomically consume a refresh token (GETDEL → single use). Returns userId or null. */
    async consumeRefresh(refreshToken) {
      const hash = sha256(refreshToken);
      const userId = await redis.getdel(refreshKey(hash));
      if (userId) await redis.srem(userSetKey(userId), hash);
      return userId;
    },

    async revokeAll(userId) {
      const hashes = await redis.smembers(userSetKey(userId));
      const m = redis.multi();
      for (const h of hashes) m.del(refreshKey(h));
      m.del(userSetKey(userId));
      await m.exec();
      return hashes.length;
    },

    async createResetToken(userId) {
      const token = randomBytes(24).toString('base64url');
      await redis.set(resetKey(sha256(token)), userId, 'EX', config.PASSWORD_RESET_TTL_SECONDS);
      return token;
    },

    consumeResetToken(token) {
      return redis.getdel(resetKey(sha256(token)));
    },
  };
}
