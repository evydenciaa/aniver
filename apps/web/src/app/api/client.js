// Production same-origin HTTP client with automatic CSRF token bootstrap.
let csrfToken = '';

function readCookie(name) {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : '';
}

export async function ensureCsrf() {
  if (csrfToken) return csrfToken;
  const r = await fetch('/api/csrf', {credentials: 'same-origin', cache: 'no-store'});
  if (r.ok) {
    const j = await r.json().catch(() => null);
    if (j?.csrf_token) csrfToken = j.csrf_token;
  }
  return csrfToken || readCookie('XSRF-TOKEN');
}

export function setCsrfToken(token) {
  if (token) csrfToken = token;
}

export class ApiError extends Error {
  constructor(status, code, body, retryAfter = null) {
    super(code || `HTTP ${status}`);
    this.status = status;
    this.code = code || 'api_error';
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

export async function apiFetch(path, {method = 'GET', body, headers = {}, signal} = {}) {
  const upper = method.toUpperCase();
  const h = {'Accept': 'application/json', ...headers};
  if (body !== undefined && !(body instanceof FormData)) {
    h['Content-Type'] = 'application/json';
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(upper)) {
    const token = await ensureCsrf();
    if (token) h['X-CSRF-TOKEN'] = token;
    const xsrf = readCookie('XSRF-TOKEN');
    if (xsrf) h['X-XSRF-TOKEN'] = xsrf;
  }
  const resp = await fetch(path, {
    method: upper,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: h,
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    signal,
  });
  const text = await resp.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch { json = {raw: text}; }
  }
  if (!resp.ok) {
    if (resp.status === 419) {
      csrfToken = '';
    }
    throw new ApiError(resp.status, json?.error || resp.statusText, json, resp.headers.get('Retry-After'));
  }
  if (json?.csrf_token) {
    csrfToken = json.csrf_token;
  }
  return json;
}
