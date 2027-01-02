import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const core = 'http://127.0.0.1:8081';
const web = 'http://127.0.0.1:3000';

async function call(origin, path, { token, body, create = false, mutate = false } = {}) {
  const response = await fetch(origin + path, {
    method: create || body !== undefined ? 'POST' : 'GET',
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(mutate && { 'Idempotency-Key': randomUUID() }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(185000),
  });
  const payload = await response.json();
  assert.ok(response.ok, `${path} HTTP ${response.status}: ${payload.error ?? payload.code ?? ''}`);
  return payload.data;
}

const { token } = await call(core, '/api/v1/auth/guest', { create: true });
const { CASHIER_ACCESS_CODE: accessCode } = parseEnv(readFileSync(new URL('../../../.env', import.meta.url), 'utf8'));
if (!accessCode) throw new Error('CASHIER_ACCESS_CODE belum disetel di .env root.');
const { token: cashierToken } = await call(core, '/api/v1/auth/cashier', {
  body: { access_code: accessCode },
});
const { session_id } = await call(core, '/api/v1/sessions', { token, create: true, mutate: true });
const sessionPath = `/api/v1/sessions/${session_id}`;

async function assertCashierCannotRunAgent(payload) {
  const response = await fetch(web + '/api/agent/turns', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cashierToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, 'SESSION_ACCESS_DENIED');
  console.log('Token kasir dapat membaca sesi, tetapi ditolak oleh AI Runtime.');
}

async function send(text, baseVersion = null) {
  const { message_id } = await call(core, `${sessionPath}/messages`, {
    token, mutate: true, body: { type: 'text', body: text },
  });
  const input = { session_id, message_id, base_version: baseVersion };
  if (baseVersion === null && text === 'Saya mau Americano') {
    const visible = await call(core, sessionPath, { token: cashierToken });
    assert.equal(visible.viewer_role, 'barista');
    assert.equal(visible.messages.at(-1).message_id, message_id);
    await assertCashierCannotRunAgent(input);
  }
  return call(web, '/api/agent/turns', { token, body: input });
}

const clarification = await send('Saya mau Americano');
assert.equal(clarification.action, 'clarification');
assert.equal(clarification.message.sender_type, 'ai_agent');
assert.equal((await call(core, sessionPath, { token })).order, null);
console.log(`Klarifikasi tersimpan: ${clarification.message.body}`);

const created = await send('Dua');
assert.equal(created.action, 'draft_created', JSON.stringify(created.message?.body ?? created.action));
assert.deepEqual(created.tools, ['search_catalog']);
const orderPath = `/api/v1/orders/${created.order.order_id}`;
const order = await call(core, orderPath, { token });
assert.equal(order.status, 'pending_approval');
assert.equal(order.version_number, 1);
assert.equal(order.items.length, 1);
assert.match(order.items[0].product_name, /Americano/i);
assert.equal(order.items[0].quantity, 2);

const cashier = await call(core, sessionPath, { token: cashierToken });
assert.equal(cashier.order.order_id, order.order_id);
assert.equal(cashier.messages.length, 3);
console.log(`Kasir dapat membaca draft v${order.version_number}: ${order.items[0].quantity} × ${order.items[0].product_name}, Rp${order.total_amount_idr}, ${order.status}`);

const revised = await send('Ubah jadi satu saja', order.version_number);
assert.equal(revised.action, 'draft_revised', JSON.stringify(revised.message?.body ?? revised.action));
const latest = await call(core, orderPath, { token });
assert.equal(latest.version_number, 2);
assert.equal(latest.items.length, 1);
assert.equal(latest.items[0].product_id, order.items[0].product_id);
assert.equal(latest.items[0].quantity, 1);
console.log(`Revisi dari konteks v${latest.version_number}: 1 × ${latest.items[0].product_name}, Rp${latest.total_amount_idr}`);

await call(core, sessionPath + '/close', { token, create: true, mutate: true });
