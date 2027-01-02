export async function POST(request: Request) {
  const authorization = request.headers.get('authorization');
  if (!authorization || !/^Bearer [a-f0-9]{64}$/.test(authorization)) {
    return Response.json({ error: 'CUSTOMER_TOKEN_REQUIRED' }, { status: 401 });
  }

  try {
    const body = await request.text();
    if (Buffer.byteLength(body) > 4096) {
      return Response.json({ error: 'REQUEST_TOO_LARGE' }, { status: 413 });
    }
    const runtime = process.env.AI_RUNTIME_URL ?? 'http://127.0.0.1:3001';
    const upstream = await fetch(new URL('/api/v1/agent/turns', runtime), {
      method: 'POST',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(175000),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch {
    return Response.json({ error: 'AGENT_UNAVAILABLE' }, { status: 502 });
  }
}
