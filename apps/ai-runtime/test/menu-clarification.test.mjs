import assert from 'node:assert/strict';
import test from 'node:test';

import { inspectCatalogRequest } from '../src/catalog-tool.mjs';
import { understandOrder } from '../src/order-understanding.mjs';

const americano = { id: 'americano', sku: 'COF-001', name: 'Americano', price_idr: 18000, is_available: true };
const cappuccino = { id: 'cappuccino', sku: 'COF-003', name: 'Cappuccino', price_idr: 27000, is_available: true };

function mockCatalog(t, products) {
  return t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).pathname, '/api/v1/products');
    return Response.json({ data: products });
  });
}

function newOrder(body) {
  return { messages: [{ sender_type: 'customer', body }], currentOrder: null };
}

test('A misspelled menu name is suggested and does not become an order', async t => {
  const fetch = mockCatalog(t, [americano, cappuccino]);
  for (const text of ['Satu Capuccino', '2 Cappucicno']) {
    const result = await understandOrder('ollama', newOrder(text));
    assert.equal(result.action, 'clarification');
    assert.match(result.message, /Cappuccino/);
  }
  assert.equal(fetch.mock.callCount(), 2);
});

test('An unavailable item blocks a partial draft and is named in the reply', async t => {
  const fetch = mockCatalog(t, [americano, { ...cappuccino, is_available: false }]);
  const result = await understandOrder('ollama', newOrder('Dua Americano dan satu Cappuccino'));
  assert.equal(result.action, 'clarification');
  assert.match(result.message, /Cappuccino sedang habis/);
  assert.match(result.message, /menu pengganti/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('Catalog suggestions skip unavailable and unrelated products', async t => {
  mockCatalog(t, [americano, { ...cappuccino, is_available: false }]);
  assert.deepEqual(await inspectCatalogRequest('Satu Capuccino'), { unavailable: [], suggestions: [] });
  assert.deepEqual(await inspectCatalogRequest('Satu Es Durian'), { unavailable: [], suggestions: [] });
});
