// Tiny gateway client shared by seed.mjs and smoke.mjs (Node >= 20, global fetch).
export const GATEWAY = process.env.GATEWAY_URL || `http://localhost:${process.env.GATEWAY_PORT || 8080}`;

export class ApiError extends Error {
  constructor(method, path, status, body) {
    super(`${method} ${path} → ${status} ${JSON.stringify(body?.error ?? body)}`);
    this.status = status;
    this.body = body;
  }
}

export async function api(method, path, { token, body, expect } = {}) {
  const res = await fetch(`${GATEWAY}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  const ok = expect ? [].concat(expect).includes(res.status) : res.ok;
  if (!ok) throw new ApiError(method, path, res.status, data);
  return { status: res.status, data, requestId: res.headers.get('x-request-id') };
}

export const login = async (email, password) =>
  (await api('POST', '/api/auth/login', { body: { email, password } })).data;

/** Wait until the gateway answers and auth can log the admin in (stack still starting). */
export async function waitForStack({ email, password, timeoutMs = 120000 }) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      return await login(email, password);
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error(`stack not ready: ${last?.message}`);
}

/** Minimal step runner with readable output; exits non-zero on the first failure. */
export function runner(title) {
  let n = 0;
  const started = Date.now();
  console.log(`\n${title}  (gateway ${GATEWAY})\n`);
  return {
    async step(name, fn) {
      n++;
      const t = Date.now();
      try {
        const out = await fn();
        console.log(`  ✔ ${String(n).padStart(2)} ${name} (${Date.now() - t}ms)`);
        return out;
      } catch (err) {
        console.error(`  ✘ ${String(n).padStart(2)} ${name}\n      ${err.message}`);
        process.exit(1);
      }
    },
    done() {
      console.log(`\nall ${n} steps passed in ${((Date.now() - started) / 1000).toFixed(1)}s\n`);
    },
  };
}

export function assert(cond, message) {
  if (!cond) throw new Error(`assertion failed: ${message}`);
}

/** Poll fn until it returns a truthy value (errors count as "not yet"). */
export async function poll(fn, { timeoutMs = 30000, intervalMs = 500, what = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      last = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ''}`);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
