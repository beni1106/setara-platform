// Phones can reach Next.js on the LAN. Keep Core and its development tokens local.
const read = /^(products(\/[a-f0-9-]{36})?|sessions(\/[a-f0-9-]{36})?|orders\/[a-f0-9-]{36}(\/ticket)?)$/;
const write = /^(auth\/(guest|cashier)|sessions(\/[a-f0-9-]{36}\/(messages|close))?|orders(\/[a-f0-9-]{36}\/(versions|approvals))?)$/;

async function forward(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join('/');
  const post = request.method === 'POST';
  if (!(post ? write : read).test(path)) {
    return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
  }
  const headers = new Headers();
  const token = request.headers.get('authorization');
  if (token) {
    if (!/^Bearer [a-f0-9]{64}$/.test(token)) {
      return Response.json({ code: 'UNAUTHORIZED' }, { status: 401 });
    }
    headers.set('Authorization', token);
  }
  const key = request.headers.get('idempotency-key');
  if (key) headers.set('Idempotency-Key', key);
  if (post) headers.set('Content-Type', 'application/json');
  const url = new URL('/api/v1/' + path, process.env.CORE_API_BASE_URL || 'http://127.0.0.1:8081');
  url.search = new URL(request.url).search;
  try {
    const body = post ? await request.text() : undefined;
    if (body && Buffer.byteLength(body) > 65536) {
      return Response.json({ code: 'REQUEST_TOO_LARGE' }, { status: 413 });
    }
    const response = await fetch(url, {
      method: request.method, headers, body, redirect: 'error',
      cache: 'no-store', signal: AbortSignal.timeout(10000),
    });
    return new Response(response.body, {
      status: response.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch {
    return Response.json({ code: 'CORE_UNAVAILABLE' }, { status: 502 });
  }
}

export { forward as GET, forward as POST };
