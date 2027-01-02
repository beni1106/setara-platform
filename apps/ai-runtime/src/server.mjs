import { createServer } from 'node:http';

import { CoreApiError, fetchCoreJson, getCoreApiOrigin } from './core-api.mjs';
import { AgentRequestError, runSessionAgent } from './session-agent.mjs';

const service = 'setara-ai-runtime';
const host = process.env.AI_RUNTIME_HOST ?? '127.0.0.1';
const port = Number(process.env.AI_RUNTIME_PORT ?? '3001');
const coreApiOrigin = getCoreApiOrigin();

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('AI_RUNTIME_PORT must be an integer from 1 to 65535');
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function checkCoreApi() {
  try {
    const payload = await fetchCoreJson('/ready', coreApiOrigin);
    return payload?.service === 'setara-core-api' && payload.status === 'ready';
  } catch {
    return false;
  }
}

async function readJson(request) {
  const contentType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw new AgentRequestError(415, 'JSON_REQUIRED');
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4096) {
      request.resume();
      throw new AgentRequestError(413, 'REQUEST_TOO_LARGE');
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AgentRequestError(400, 'INVALID_JSON');
  }
}

const server = createServer(async (request, response) => {
  const path = request.url?.split('?', 1)[0];

  if (request.method === 'GET' && path === '/health') {
    sendJson(response, 200, { service, status: 'ok' });
    return;
  }

  if (request.method === 'POST' && path === '/api/v1/agent/turns') {
    try {
      const input = await readJson(request);
      const data = await runSessionAgent(coreApiOrigin, request.headers.authorization, input);
      sendJson(response, 200, { data });
    } catch (error) {
      if (error instanceof AgentRequestError) {
        sendJson(response, error.status, { error: error.code });
      } else if (error instanceof CoreApiError && [409, 422].includes(error.status)) {
        const code = /^[A-Z_]{1,64}$/.test(error.code ?? '') ? error.code : 'CORE_API_REJECTED';
        sendJson(response, error.status, { error: code });
      } else {
        sendJson(response, 502, { error: 'CORE_API_REQUEST_FAILED' });
      }
    }
    return;
  }

  if (request.method === 'GET' && path === '/ready') {
    const ready = await checkCoreApi();
    sendJson(response, ready ? 200 : 503, {
      service,
      status: ready ? 'ready' : 'not_ready',
      core_api: ready ? 'ready' : 'unavailable',
    });
    return;
  }

  sendJson(response, 404, { error: 'NOT_FOUND' });
});

server.listen(port, host, () => {
  console.log(`${service} listening on ${host}:${port}`);
});
