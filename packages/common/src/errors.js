// Consistent error shape: { "error": { "code", "message", "details" } }
import { ZodError } from 'zod';
import { trace, SpanStatusCode } from '@opentelemetry/api';

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message = 'Bad request', details) => new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = 'Not allowed') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Not found', details) => new AppError(404, 'NOT_FOUND', message, details);
export const conflict = (message = 'Conflict', details, code = 'CONFLICT') => new AppError(409, code, message, details);
export const unavailable = (message = 'Service unavailable', details) =>
  new AppError(503, 'UPSTREAM_UNAVAILABLE', message, details);

/** Error raised by the HTTP client for a non-2xx upstream response. */
export class UpstreamError extends Error {
  constructor({ service, status, code, message, details }) {
    super(message || `Upstream ${service} responded ${status}`);
    this.name = 'UpstreamError';
    this.service = service;
    this.status = status; // upstream status (0 = unreachable / timeout)
    this.code = code;
    this.details = details;
  }
}

function toResponse(err) {
  if (err instanceof ZodError) {
    return {
      status: 400,
      body: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }
  if (err instanceof AppError) {
    return { status: err.status, body: { code: err.code, message: err.message, details: err.details } };
  }
  if (err instanceof UpstreamError) {
    const status = err.status === 0 || err.status >= 500 ? 503 : 502;
    return {
      status,
      body: {
        code: 'UPSTREAM_UNAVAILABLE',
        message: `Dependency ${err.service} failed`,
        details: { service: err.service, status: err.status, code: err.code },
      },
    };
  }
  // body-parser errors
  if (err?.type === 'entity.parse.failed') {
    return { status: 400, body: { code: 'INVALID_JSON', message: 'Malformed JSON body' } };
  }
  if (err?.type === 'entity.too.large') {
    return { status: 413, body: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' } };
  }
  return { status: 500, body: { code: 'INTERNAL', message: 'Internal server error' } };
}

export function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    const { status, body } = toResponse(err);
    const span = trace.getActiveSpan();
    if (status >= 500) {
      logger.error({ err, status, path: req.originalUrl }, 'request failed');
      span?.recordException(err);
      span?.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
    } else {
      logger.debug({ code: body.code, status, path: req.originalUrl }, 'request rejected');
    }
    if (res.headersSent) return res.end();
    res.status(status).json({ error: body });
  };
}

export function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
}
