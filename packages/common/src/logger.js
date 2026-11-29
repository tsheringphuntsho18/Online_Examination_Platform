// pino JSON logs to stdout. Every line carries service, trace_id, span_id, request_id.
import pino from 'pino';
import { getContext, traceIds } from './context.js';

export function createLogger({ service, level = 'info' }) {
  return pino({
    level,
    base: { service },
    messageKey: 'msg',
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
    mixin() {
      const { requestId, userId } = getContext();
      return { ...traceIds(), request_id: requestId ?? null, ...(userId ? { user_id: userId } : {}) };
    },
    redact: {
      paths: ['password', 'newPassword', '*.password', '*.newPassword', 'req.headers.authorization', 'refreshToken', '*.refreshToken'],
      censor: '[redacted]',
    },
  });
}

const QUIET = new Set(['/healthz', '/readyz', '/metrics']);

/** Logs one line per finished request (probe/scrape endpoints at debug level). */
export function httpLogger(logger) {
  return (req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      const quiet = QUIET.has(req.path);
      const lvl = quiet ? 'debug' : res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      logger[lvl](
        {
          http: {
            method: req.method,
            path: req.originalUrl.split('?')[0],
            status_code: res.statusCode,
            duration_ms: Math.round(durationMs * 10) / 10,
          },
        },
        'request completed',
      );
    });
    next();
  };
}
