import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { z, env, annotate, runWithContext, getContext, setHttpRoute, normalizeRoute } from '@exam/common';
import { ROUTES, matchRoute, isPublic } from './routes/table.js';
import { createProxy } from './routes/proxy.js';
import { verifyAccessToken } from './routes/jwt.js';

const upstreamConfig = Object.fromEntries(ROUTES.map((r) => [r.env, z.string().url().optional()]));

export default {
  jsonBody: false, // bodies are streamed to the upstream untouched
  config: {
    JWT_SECRET: z.string().min(16),
    JWT_ISSUER: env.str('exam-platform'),
    JWT_AUDIENCE: env.str('exam-platform'),
    UPSTREAM_TIMEOUT_MS: env.int(15000),
    RATE_LIMIT_WINDOW_MS: env.int(60000),
    RATE_LIMIT_MAX: env.int(1200), // per user (or IP when anonymous) per window
    AUTH_RATE_LIMIT_MAX: env.int(60), // public auth endpoints, per IP per window
    RATE_LIMIT_ENABLED: env.bool.default(true),
    CORS_ORIGINS: z.string().optional(), // "*" or comma-separated origins
    ...upstreamConfig,
  },

  setup({ app, config, logger, metrics }) {
    const upstreamErrors = metrics.counter({
      name: 'gateway_upstream_errors_total',
      help: 'Failed upstream requests',
      labelNames: ['upstream', 'reason'],
    });
    const authFailures = metrics.counter({
      name: 'gateway_auth_failures_total',
      help: 'Rejected requests due to missing/invalid JWT',
      labelNames: ['reason'],
    });
    const rateLimited = metrics.counter({
      name: 'gateway_rate_limited_total',
      help: 'Requests rejected by the rate limiter',
      labelNames: ['limiter'],
    });

    const forward = createProxy({ timeoutMs: config.UPSTREAM_TIMEOUT_MS, logger, upstreamErrors });
    const active = ROUTES.filter((r) => config[r.env]);
    logger.info({ routes: active.map((r) => `${r.prefix} -> ${config[r.env]}`) }, 'gateway routes');

    // CORS (only needed when the frontend is served from another origin, e.g. `vite dev`).
    if (config.CORS_ORIGINS) {
      const allowed = config.CORS_ORIGINS.split(',').map((s) => s.trim());
      app.use((req, res, next) => {
        const origin = req.get('origin');
        if (origin && (allowed.includes('*') || allowed.includes(origin))) {
          res.set('Access-Control-Allow-Origin', origin);
          res.set('Vary', 'Origin');
          res.set('Access-Control-Allow-Headers', 'authorization, content-type, x-request-id');
          res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
          res.set('Access-Control-Expose-Headers', 'x-request-id');
        }
        if (req.method === 'OPTIONS') return res.status(204).end();
        next();
      });
    }

    const limiterHandler = (name) => (req, res) => {
      rateLimited.inc({ limiter: name });
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } });
    };
    const authLimiter = rateLimit({
      windowMs: config.RATE_LIMIT_WINDOW_MS,
      limit: config.AUTH_RATE_LIMIT_MAX,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip),
      handler: limiterHandler('auth'),
      skip: () => !config.RATE_LIMIT_ENABLED,
    });
    const generalLimiter = rateLimit({
      windowMs: config.RATE_LIMIT_WINDOW_MS,
      limit: config.RATE_LIMIT_MAX,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      keyGenerator: (req) => (req.user ? `u:${req.user.id}` : `ip:${ipKeyGenerator(req.ip)}`),
      handler: limiterHandler('general'),
      skip: () => !config.RATE_LIMIT_ENABLED,
    });

    app.use('/api', (req, res, next) => {
      res.set('x-served-by', 'api-gateway'); // visible marker for the GitOps rollout demo
      const path = req.originalUrl.split('?')[0];

      // Service-to-service routes are never exposed.
      if (/(^|\/)internal(\/|$)/.test(path)) {
        return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
      }

      const route = matchRoute(path);
      setHttpRoute(normalizeRoute(path)); // span name "GET /api/auth/me" instead of "GET /api"
      if (!route) return res.status(404).json({ error: { code: 'NOT_FOUND', message: `No service for ${path}` } });
      const target = config[route.env];
      if (!target) {
        return res
          .status(503)
          .json({ error: { code: 'UPSTREAM_UNAVAILABLE', message: `${route.prefix} is not configured` } });
      }

      if (isPublic(route, req.method, path)) {
        res.locals.metricsRoute = path;
        return authLimiter(req, res, () => forward(req, res, route, target));
      }

      try {
        req.user = verifyAccessToken(req.get('authorization'), {
          secret: config.JWT_SECRET,
          issuer: config.JWT_ISSUER,
          audience: config.JWT_AUDIENCE,
        });
      } catch (err) {
        authFailures.inc({ reason: err.code });
        res.locals.metricsRoute = route.prefix;
        return res.status(401).json({ error: { code: err.code, message: err.message } });
      }
      annotate({ 'enduser.id': req.user.id, 'enduser.role': req.user.role });
      // Re-enter the request context with the now-known identity (for logs).
      const ctx = getContext();
      runWithContext({ ...ctx, userId: req.user.id, userRole: req.user.role }, () =>
        generalLimiter(req, res, () => forward(req, res, route, target)),
      );
    });
  },
};
