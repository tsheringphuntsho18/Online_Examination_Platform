// Streaming reverse proxy built on node:http (auto-instrumented → traceparent is injected).
import http from 'node:http';
import { getContext, normalizeRoute } from '@exam/common';

const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];

const agent = new http.Agent({ keepAlive: true, maxSockets: 512 });

export function createProxy({ timeoutMs, logger, upstreamErrors }) {
  return function forward(req, res, route, target) {
    const url = new URL(target);
    const headers = { ...req.headers };
    for (const h of HOP_BY_HOP) delete headers[h];
    // Identity is asserted by the gateway only; never trust client-provided values.
    delete headers['x-user-id'];
    delete headers['x-user-role'];
    delete headers.authorization;
    headers.host = url.host;
    headers['x-request-id'] = getContext().requestId;
    headers['x-forwarded-for'] = req.headers['x-forwarded-for'] ? `${req.headers['x-forwarded-for']}, ${req.ip}` : req.ip;
    headers['x-forwarded-proto'] = req.protocol;
    if (req.user) {
      headers['x-user-id'] = req.user.id;
      headers['x-user-role'] = req.user.role;
    }

    const upstream = route.env.replace(/_URL$/, '').toLowerCase().replace(/_/g, '-');
    res.locals.metricsRoute = route.prefix;

    const preq = http.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || 80,
      method: req.method,
      path: req.originalUrl,
      headers,
      agent,
      timeout: timeoutMs,
    });

    preq.on('response', (pres) => {
      // Bounded label cardinality: unknown paths under a prefix collapse into one series.
      res.locals.metricsRoute = pres.statusCode === 404 ? `${route.prefix}/unmatched` : normalizeRoute(req.originalUrl);
      const out = { ...pres.headers };
      for (const h of HOP_BY_HOP) delete out[h];
      res.writeHead(pres.statusCode, out);
      pres.pipe(res);
    });

    preq.on('timeout', () => preq.destroy(Object.assign(new Error('upstream timeout'), { code: 'ETIMEDOUT' })));

    preq.on('error', (err) => {
      const timeout = err.code === 'ETIMEDOUT';
      upstreamErrors.inc({ upstream, reason: timeout ? 'timeout' : err.code || 'error' });
      logger.warn({ upstream, err: { message: err.message, code: err.code } }, 'upstream request failed');
      if (res.headersSent) return res.destroy(err);
      res.status(timeout ? 504 : 503).json({
        error: {
          code: timeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
          message: `${upstream} is unavailable`,
        },
      });
    });

    // Abort the upstream call if the client goes away mid-request.
    res.on('close', () => {
      if (!res.writableFinished) preq.destroy();
    });

    req.pipe(preq);
  };
}
