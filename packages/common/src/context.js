// Per-request / per-message context (request id + caller identity) via AsyncLocalStorage.
// The logger, HTTP client and audit publisher read from here, so handlers never pass it around.
import { AsyncLocalStorage } from 'node:async_hooks';
import { trace } from '@opentelemetry/api';

const als = new AsyncLocalStorage();

/** @returns {{requestId?: string, userId?: string, userRole?: string}} */
export function getContext() {
  return als.getStore() || {};
}

export function runWithContext(ctx, fn) {
  return als.run({ ...ctx }, fn);
}

/** Current trace/span ids (empty strings when there is no active span). */
export function traceIds() {
  const span = trace.getActiveSpan();
  const sc = span?.spanContext();
  if (!sc || !sc.traceId || /^0+$/.test(sc.traceId)) return { trace_id: null, span_id: null };
  return { trace_id: sc.traceId, span_id: sc.spanId };
}
