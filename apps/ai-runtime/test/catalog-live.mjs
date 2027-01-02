import assert from 'node:assert/strict';
import test from 'node:test';

import { searchCatalog } from '../src/catalog-tool.mjs';

test('Satu Americano resolves to the seeded Core API product', async () => {
  const fixture = { text: 'Satu Americano', query: 'Americano', quantity: 1 };
  const { products } = await searchCatalog.execute({ query: fixture.query });
  assert.equal(products.length, 1, 'Expected exactly one Americano in the development catalog');
  const [product] = products;
  assert.equal(product.product_id, '10000000-0000-4000-8000-000000000001');
  assert.equal(product.sku, 'COF-001');
  assert.equal(product.name, 'Americano');
  assert.equal(product.price_idr, 18000);
  assert.equal(product.is_available, true);

  console.log(JSON.stringify({
    text: fixture.text,
    tool: 'search_catalog',
    product_id: product.product_id,
    quantity: fixture.quantity,
    quantity_source: 'test_fixture',
  }));
});

test('Catalog search returns no products for an unknown name', async () => {
  const result = await searchCatalog.execute({ query: '__missing_setara_product__' });
  assert.deepEqual(result, { products: [] });
});

test('A combined catalog query resolves the two named products', async () => {
  const { products } = await searchCatalog.execute({ query: 'Dua Americano dan tiga Cafe Latte' });
  assert.deepEqual(products.map(product => product.name).sort(), ['Americano', 'Cafe Latte']);
});

test('Catalog search rejects a blank query', async () => {
  await assert.rejects(searchCatalog.execute({ query: ' ' }), TypeError);
});
