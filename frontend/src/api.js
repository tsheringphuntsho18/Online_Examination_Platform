// Gateway client. Tokens live in localStorage; an expired access token is refreshed once, transparently.
const KEY = 'exam.auth';

export const session = {
  get: () => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || null;
    } catch {
      return null;
    }
  },
  set: (v) => localStorage.setItem(KEY, JSON.stringify(v)),
  clear: () => localStorage.removeItem(KEY),
};

export class ApiError extends Error {
  constructor(status, error) {
    super(error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = error?.code;
    this.details = error?.details;
  }
}

let refreshing = null;
async function refresh() {
  const s = session.get();
  if (!s?.refreshToken) throw new ApiError(401, { code: 'UNAUTHORIZED', message: 'Please log in again' });
  refreshing ??= fetch('/api/auth/refresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: s.refreshToken }),
  })
    .then(async (res) => {
      const data = await res.json();
      if (!res.ok) {
        session.clear();
        window.dispatchEvent(new Event('auth:logout'));
        throw new ApiError(res.status, data.error);
      }
      session.set({ user: data.user, accessToken: data.accessToken, refreshToken: data.refreshToken });
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function api(method, path, body, { retry = true, keepalive = false } = {}) {
  const s = session.get();
  const res = await fetch(path, {
    method,
    keepalive,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(s?.accessToken ? { authorization: `Bearer ${s.accessToken}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry && s?.refreshToken && !path.startsWith('/api/auth/login')) {
    await refresh();
    return api(method, path, body, { retry: false, keepalive });
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error);
  return data;
}

export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b ?? {});
export const put = (p, b) => api('PUT', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);
