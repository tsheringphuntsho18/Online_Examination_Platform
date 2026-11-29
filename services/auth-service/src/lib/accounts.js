// Account creation spans two services: credentials here, profile/role in user-service.
// The credentials insert and the user-service call share one transaction, so a failed profile
// creation rolls the credentials back (user-service's create is idempotent on id, so retries are safe).
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import { conflict, UpstreamError } from '@exam/common';

export function createAccounts({ db, users, config, emailPolicy }) {
  return {
    async create({ email, password, fullName, role }) {
      const normalized = email.trim().toLowerCase();
      emailPolicy.assertAllowed(normalized); // every account (self-registered, admin-created, bootstrap)
      const hash = await bcrypt.hash(password, config.BCRYPT_ROUNDS);
      const id = randomUUID();
      try {
        return await db.tx(async (client) => {
          await client.query('INSERT INTO credentials (user_id, email, password_hash) VALUES ($1, $2, $3)', [
            id,
            normalized,
            hash,
          ]);
          const { user } = await users.post(
            '/internal/users',
            { id, email: normalized, fullName, role },
            { idempotent: true },
          );
          return user;
        });
      } catch (err) {
        if (err.code === '23505' || (err instanceof UpstreamError && err.status === 409)) {
          throw conflict('Email is already registered', undefined, 'EMAIL_TAKEN');
        }
        throw err;
      }
    },
  };
}
