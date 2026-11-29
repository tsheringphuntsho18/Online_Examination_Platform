// Service-to-service HTTP client (global fetch; trace context is injected by the undici instrumentation).
// Adds X-Request-Id and forwards the caller identity, applies a timeout, and retries idempotent
// calls on network errors / 5xx with backoff.
import { getContext } from './context.js';
import { UpstreamError } from './errors.js';
import { backoff, sleep } from './retry.js';

const IDEMPOTENT = new Set(['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS']);

export function createHttpClient({ timeoutMs = 5000, retries = 2, logger }) {
  async function request(baseUrl, path, { method = 'GET', body, query, headers = {}, idempotent, timeout = timeoutMs } = {}) {
    const url = new URL(path, baseUrl);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const service = new URL(baseUrl).hostname;
    const { requestId, userId, userRole } = getContext();
    const h = { accept: 'application/json', ...headers };
    if (requestId) h['x-request-id'] = requestId;
    if (userId) h['x-user-id'] = userId;
    if (userRole) h['x-user-role'] = userRole;
    if (body !== undefined) h['content-type'] = 'application/json';

    const canRetry = idempotent ?? IDEMPOTENT.has(method);
    const attempts = canRetry ? retries + 1 : 1;

    for (let attempt = 1; ; attempt++) {
      let res;
      try {
        res = await fetch(url, {
          method,
          headers: h,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeout),
        });
      } catch (err) {
        if (attempt < attempts) {
          await sleep(backoff(attempt, 100, 1000));
          continue;
        }
        logger?.warn({ upstream: service, url: url.pathname, err: { message: err.message } }, 'upstream unreachable');
        throw new UpstreamError({ service, status: 0, code: err.name, message: `${service} unreachable: ${err.message}` });
      }

      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { raw: text };
        }
      }
      if (res.ok) return data;
      if (res.status >= 500 && attempt < attempts) {
        await sleep(backoff(attempt, 100, 1000));
        continue;
      }
      throw new UpstreamError({
        service,
        status: res.status,
        code: data?.error?.code,
        message: data?.error?.message,
        details: data?.error?.details,
      });
    }
  }

  /** Bind a client to one base URL: const users = http.to(cfg.USER_SERVICE_URL); users.get('/internal/users/x') */
  function to(baseUrl) {
    return {
      get: (path, opts) => request(baseUrl, path, { ...opts, method: 'GET' }),
      post: (path, body, opts) => request(baseUrl, path, { ...opts, method: 'POST', body }),
      put: (path, body, opts) => request(baseUrl, path, { ...opts, method: 'PUT', body }),
      patch: (path, body, opts) => request(baseUrl, path, { ...opts, method: 'PATCH', body }),
      delete: (path, opts) => request(baseUrl, path, { ...opts, method: 'DELETE' }),
    };
  }

  return { request, to };
}
