// Reverse proxy built on node:http (auto-instrumented → traceparent is injected).
// Request bodies are buffered (they are small JSON; services accept ≤ 256 kB) so that a request can be re-sent once
// when a pooled keep-alive socket turns out to be closed by an upstream pod that is shutting down (Phase 4).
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
const MAX_BODY = 1024 * 1024;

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

    const fail = (err) => {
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
    };

    const send = (body, attempt) => {
      const h = { ...headers };
      if (body.length) h['content-length'] = String(body.length);
      const preq = http.request({
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 80,
        method: req.method,
        path: req.originalUrl,
        headers: h,
        agent,
        timeout: timeoutMs,
      });

      preq.on('response', (pres) => {
        // Bounded label cardinality: unknown paths under a prefix collapse into one series.
        res.locals.metricsRoute = pres.statusCode === 404 ? `${route.prefix}/unmatched` : normalizeRoute(req.originalUrl);
        const out = { ...pres.headers };
        for (const hh of HOP_BY_HOP) delete out[hh];
        res.writeHead(pres.statusCode, out);
        pres.pipe(res);
      });

      preq.on('timeout', () => preq.destroy(Object.assign(new Error('upstream timeout'), { code: 'ETIMEDOUT' })));

      preq.on('error', (err) => {
        // The pooled socket was closed by the upstream (e.g. a pod in graceful shutdown closing idle keep-alive
        // connections) before our request reached it: nothing was processed, so re-send once on a new connection.
        if (attempt === 0 && preq.reusedSocket && err.code === 'ECONNRESET' && !res.headersSent) {
          upstreamErrors.inc({ upstream, reason: 'reused_socket_retry' });
          return send(body, 1);
        }
        fail(err);
      });

      // Abort the upstream call if the client goes away mid-request.
      res.on('close', () => {
        if (!res.writableFinished) preq.destroy();
      });

      preq.end(body);
    };

    // Buffer the (small) request body, then forward.
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        req.destroy();
        if (!res.headersSent) res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' } });
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (size <= MAX_BODY) send(Buffer.concat(chunks), 0);
    });
    req.on('error', (err) => logger.debug({ err: { message: err.message } }, 'client request aborted'));
  };
}
