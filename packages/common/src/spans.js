import { trace, context, SpanStatusCode } from '@opentelemetry/api';
import { getRPCMetadata, RPCType } from '@opentelemetry/core';

const tracer = trace.getTracer('@exam/app');

/**
 * Run fn inside a manual span (child of the active span). Records exceptions and sets error status.
 * Usage: await withSpan('grade submission', { 'exam.attempt_id': id }, async (span) => { ... })
 */
export function withSpan(name, attributes, fn) {
  if (typeof attributes === 'function') {
    fn = attributes;
    attributes = {};
  }
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn(span);
    } catch (err) {
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      throw err;
    } finally {
      span.end();
    }
  });
}

/** Add attributes to the currently active span (no-op without one). */
export function annotate(attributes) {
  trace.getActiveSpan()?.setAttributes(attributes);
}

/** Set the HTTP route used to name the incoming server span (e.g. the gateway's proxied path). */
export function setHttpRoute(route) {
  const md = getRPCMetadata(context.active());
  if (md?.type === RPCType.HTTP) md.route = route;
}
