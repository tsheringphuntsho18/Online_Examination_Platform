// 12-factor config: environment variables only, validated with zod.
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

export const env = {
  bool,
  int: (def) => z.coerce.number().int().default(def),
  str: (def) => (def === undefined ? z.string().min(1) : z.string().min(1).default(def)),
  url: () => z.string().url(),
};

const baseShape = {
  SERVICE_NAME: z.string().min(1),
  NODE_ENV: z.string().default('production'),
  PORT: env.int(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SHUTDOWN_TIMEOUT_MS: env.int(10000),
  TRUST_PROXY: z.string().optional(), // express 'trust proxy' setting (gateway behind ingress)
  HTTP_CLIENT_TIMEOUT_MS: env.int(5000),
  HTTP_CLIENT_RETRIES: env.int(2),
  // Data stores (required only when the service declares it uses them)
  DATABASE_URL: z.string().optional(),
  PG_POOL_MAX: env.int(5),
  REDIS_URL: z.string().optional(),
  AMQP_URL: z.string().optional(),
  AMQP_EXCHANGE: env.str('exam.events'),
  AMQP_PREFETCH: env.int(10),
  AMQP_MAX_RETRIES: env.int(3),
  AMQP_RETRY_DELAY_MS: env.int(5000),
};

/**
 * Load and validate config. `extraShape` is a zod shape with the service's own variables.
 * `requires` lists base keys that must be present for this service (e.g. ['DATABASE_URL']).
 */
export function loadConfig(extraShape = {}, requires = [], source = process.env) {
  const schema = z.object({ ...baseShape, ...extraShape }).superRefine((cfg, ctx) => {
    for (const key of requires) {
      if (!cfg[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required` });
    }
  });
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    // Logger is not configured yet; write a JSON line so it still parses in Loki.
    process.stderr.write(
      JSON.stringify({ level: 'fatal', service: source.SERVICE_NAME, msg: `invalid configuration\n${problems}` }) + '\n',
    );
    process.exit(1);
  }
  return Object.freeze(result.data);
}
