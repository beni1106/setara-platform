import assert from 'node:assert/strict';
import test from 'node:test';

import { understandOrder } from '../src/order-understanding.mjs';

const currentOrder = {
  items: [
    { order_item_id: 'americano-item', product_id: 'americano', product_name: 'Americano', quantity: 2, customization: {} },
    { order_item_id: 'latte-item', product_id: 'latte', product_name: 'Cafe Latte', quantity: 3, customization: { note: 'Tanpa gula' } },
  ],
};
const catalog = currentOrder.items.map(item => ({
  id: item.product_id,
  sku: item.product_id,
  name: item.product_name,
  price_idr: 18000,
  is_available: true,
}));
const customer = body => ({ sender_type: 'customer', body });

function replyWithItems(t, getItems) {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/api/v1/products') return Response.json({ data: catalog });
    assert.equal(path, '/api/chat');
    const { format } = JSON.parse(options.body);
    if (!format) {
      return Response.json({ message: {
        tool_calls: [{ function: { name: 'search_catalog', arguments: { query: 'Americano' } } }],
      } });
    }
    return Response.json({ message: {
      content: JSON.stringify({ action: 'draft', message: null, options: [], items: getItems() }),
    } });
  });
}

test('A quantity change with no target asks for clarification in a multi-item draft', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('An ambiguous edit needs no model call.'));
  const result = await understandOrder('ollama', { messages: [customer('Ubah jadi satu saja')], currentOrder });
  assert.equal(result.action, 'clarification');
  assert.equal(fetch.mock.callCount(), 0);
});

test('A targeted quantity change cannot remove or change another item', async t => {
  const americano = { product_id: 'p1', order_item_id: 'i1', quantity: 1, update_note: false, note: null };
  const latte = { product_id: 'p2', order_item_id: 'i2', quantity: 3, update_note: false, note: null };
  const input = { messages: [customer('Ubah jumlah Americano jadi satu saja')], currentOrder };
  const examples = [
    { items: [americano], action: 'clarification' },
    { items: [americano, { ...latte, quantity: 1 }], action: 'clarification' },
    { items: [americano, { ...latte, update_note: true }], action: 'clarification' },
    { items: [americano, latte], action: 'draft' },
  ];
  let items = examples[0].items;
  replyWithItems(t, () => items);
  for (const example of examples) {
    items = example.items;
    const result = await understandOrder('ollama', input);
    assert.equal(result.action, example.action);
    if (result.action === 'draft') {
      assert.deepEqual(result.items[1], {
        product_id: 'latte',
        order_item_id: 'latte-item',
        quantity: 3,
        customization: { note: 'Tanpa gula' },
      });
    }
  }
});
