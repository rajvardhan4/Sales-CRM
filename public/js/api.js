// Thin fetch wrapper: same-origin cookies, CSRF header on every write, JSON errors.
export const state = { user: null, csrf: null, meta: null };

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

export async function api(path, { method = 'GET', body, form, query, keepalive } = {}) {
  let url = `/api${path}`;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') qs.set(k, v);
    const s = qs.toString();
    if (s) url += `?${s}`;
  }
  const headers = { Accept: 'application/json' };
  if (method !== 'GET' && state.csrf) headers['X-CSRF-Token'] = state.csrf;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin', cache: 'no-store', keepalive: Boolean(keepalive) });
  } catch {
    throw new ApiError(0, 'No internet connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me' && path !== '/setup') {
    onUnauthorized();
  }
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  return data;
}

export async function loadMeta() {
  state.meta = await api('/meta');
  return state.meta;
}

export const isManager = () => state.user && (state.user.role === 'admin' || state.user.role === 'manager');
export const isAdmin = () => state.user?.role === 'admin';
export const stageLabel = (k) => state.meta?.stages.find((s) => s.key === k)?.label || k;
export const outcomeLabel = (k) => state.meta?.outcomes.find((o) => o.key === k)?.label || k;
