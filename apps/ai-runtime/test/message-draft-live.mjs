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

async function send(text, baseVersion = null, sessionId = session_id) {
  const path = `/api/v1/sessions/${sessionId}`;
  const { message_id } = await call(core, `${path}/messages`, {
    token, mutate: true, body: { type: 'text', body: text },
  });
  const input = { session_id: sessionId, message_id, base_version: baseVersion };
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

const mixed = await call(core, '/api/v1/sessions', { token, create: true, mutate: true });
try {
  const result = await send('Dua Americano dan tiga Cafe Latte', null, mixed.session_id);
  assert.equal(result.action, 'draft_created', result.message?.body);
  assert.deepEqual(result.tools, ['search_catalog']);
  const path = `/api/v1/orders/${result.order.order_id}`;
  const before = await call(core, path, { token });
  const itemsAndQuantities = draft => Object.fromEntries(draft.items.map(item => [item.product_name, item.quantity]));
  assert.deepEqual(itemsAndQuantities(before), { Americano: 2, 'Cafe Latte': 3 });
  assert.equal(before.items.length, 2);
  assert.equal(before.total_amount_idr, 111000);
  console.log('Draft campuran v1: 2 Americano + 3 Cafe Latte, Rp111000.');

  const ambiguous = await send('Ubah jadi empat saja', before.version_number, mixed.session_id);
  assert.equal(ambiguous.action, 'clarification', ambiguous.message?.body);
  assert.equal((await call(core, path, { token })).order_version_id, before.order_version_id);
  console.log(`Revisi tanpa nama menu menunggu klarifikasi: ${ambiguous.message.body}`);

  const targeted = await send('Ubah jumlah Americano jadi satu saja', before.version_number, mixed.session_id);
  assert.equal(targeted.action, 'draft_revised', targeted.message?.body);
  const after = await call(core, path, { token: cashierToken });
  assert.equal(after.version_number, 2);
  assert.equal(after.items.length, 2);
  assert.deepEqual(itemsAndQuantities(after), { Americano: 1, 'Cafe Latte': 3 });
  assert.deepEqual(after.items.find(item => item.product_name === 'Cafe Latte'),
    before.items.find(item => item.product_name === 'Cafe Latte'));
  assert.equal(after.total_amount_idr, 93000);
  console.log('Draft campuran v2: 1 Americano + 3 Cafe Latte, Rp93000. Item Latte tidak berubah.');
} finally {
  await call(core, `/api/v1/sessions/${mixed.session_id}/close`, { token, create: true, mutate: true });
}

const menu = await call(core, '/api/v1/sessions', { token, create: true, mutate: true });
const menuSessionPath = `/api/v1/sessions/${menu.session_id}`;
try {
  const unknown = await send('Satu Es Durian', null, menu.session_id);
  assert.equal(unknown.action, 'clarification', unknown.message?.body);
  assert.equal((await call(core, menuSessionPath, { token })).order, null);
  console.log('Es Durian tidak cocok dengan katalog dan tidak membuat draft.');

  const typo = await send('Satu Capuccino', null, menu.session_id);
  assert.equal(typo.action, 'clarification', typo.message?.body);
  assert.match(typo.message.body, /Cappuccino/);
  assert.equal((await call(core, menuSessionPath, { token })).order, null);
  console.log(`Klarifikasi salah ketik: ${typo.message.body}`);

  const corrected = await send('Satu Cappuccino', null, menu.session_id);
  assert.equal(corrected.action, 'draft_created', corrected.message?.body);
  const correctedOrder = await call(core, `/api/v1/orders/${corrected.order.order_id}`, { token });
  assert.equal(correctedOrder.items.length, 1);
  assert.equal(correctedOrder.items[0].product_name, 'Cappuccino');
  assert.equal(correctedOrder.items[0].quantity, 1);
  assert.equal(correctedOrder.total_amount_idr, 27000);
  console.log('Setelah nama dikonfirmasi, draft berisi 1 Cappuccino seharga Rp27000.');
} finally {
  await call(core, menuSessionPath + '/close', { token, create: true, mutate: true });
}
