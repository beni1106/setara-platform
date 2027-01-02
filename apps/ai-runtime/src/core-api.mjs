export function getCoreApiOrigin() {
  const origin = new URL(process.env.CORE_API_BASE_URL ?? 'http://127.0.0.1:8081');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.pathname !== '/' ||
      origin.search || origin.hash || origin.username || origin.password) {
    throw new Error('CORE_API_BASE_URL must be an HTTP or HTTPS origin, with no path or credentials');
  }
  return origin;
}

export class CoreApiError extends Error {
  constructor(status, code) {
    super(`Core API returned HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

export async function fetchCoreJson(path, origin, { token, body, idempotencyKey } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(new URL(path, origin), {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new CoreApiError(response.status, error?.code);
  }
  return response.json();
}
