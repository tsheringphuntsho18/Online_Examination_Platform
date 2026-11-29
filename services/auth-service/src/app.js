import { z, env, retryForever } from '@exam/common';
import { authRoutes } from './routes/auth.js';
import { createTokenService } from './lib/tokens.js';
import { createAccounts } from './lib/accounts.js';
import { createEmailPolicy } from './lib/email-policy.js';

export default {
  postgres: { migrations: new URL('./db/migrations/', import.meta.url) },
  redis: true,
  amqp: true, // audit events
  config: {
    JWT_SECRET: z.string().min(16),
    JWT_ISSUER: env.str('exam-platform'),
    JWT_AUDIENCE: env.str('exam-platform'),
    JWT_ACCESS_TTL_SECONDS: env.int(900),
    REFRESH_TOKEN_TTL_SECONDS: env.int(7 * 24 * 3600),
    PASSWORD_RESET_TTL_SECONDS: env.int(1800),
    BCRYPT_ROUNDS: env.int(10),
    USER_SERVICE_URL: z.string().url(),
    BOOTSTRAP_ADMIN_EMAIL: z.email().optional(),
    BOOTSTRAP_ADMIN_PASSWORD: z.string().min(8).optional(),
    BOOTSTRAP_ADMIN_NAME: env.str('Platform Admin'),
    ALLOWED_EMAIL_DOMAINS: z.string().default(''), // e.g. "rub.edu.bt" (comma-separated); empty = any domain
  },

  setup(ctx) {
    const { app, config, db, redis, http, logger, isStopped } = ctx;
    const users = http.to(config.USER_SERVICE_URL);
    const tokens = createTokenService({ config, redis: redis.client });
    const emailPolicy = createEmailPolicy(config.ALLOWED_EMAIL_DOMAINS);
    const accounts = createAccounts({ db, users, config, emailPolicy });
    ctx.logger.info({ allowed_email_domains: emailPolicy.domains }, 'email domain policy');
    if (config.BOOTSTRAP_ADMIN_EMAIL && !emailPolicy.isAllowed(config.BOOTSTRAP_ADMIN_EMAIL)) {
      ctx.logger.error({ email: config.BOOTSTRAP_ADMIN_EMAIL }, 'BOOTSTRAP_ADMIN_EMAIL is outside ALLOWED_EMAIL_DOMAINS; it will not be created');
    }

    app.use('/api/auth', authRoutes({ ...ctx, tokens, accounts, users, emailPolicy }));

    // Idempotently create the first admin (retries until postgres + user-service are reachable).
    if (config.BOOTSTRAP_ADMIN_EMAIL && config.BOOTSTRAP_ADMIN_PASSWORD && emailPolicy.isAllowed(config.BOOTSTRAP_ADMIN_EMAIL)) {
      retryForever(
        async () => {
          await db.ready();
          const email = config.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
          const { rows } = await db.query('SELECT 1 FROM credentials WHERE email = $1', [email]);
          if (rows.length) return;
          try {
            await accounts.create({
              email,
              password: config.BOOTSTRAP_ADMIN_PASSWORD,
              fullName: config.BOOTSTRAP_ADMIN_NAME,
              role: 'admin',
            });
            logger.info({ email }, 'bootstrap admin created');
          } catch (err) {
            if (err.code !== 'EMAIL_TAKEN') throw err; // another replica won the race
          }
        },
        { logger, what: 'bootstrap admin', isStopped },
      );
    }
  },
};
