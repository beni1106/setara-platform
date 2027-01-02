import { fetchCoreJson, getCoreApiOrigin } from './core-api.mjs';

const catalogPath = '/api/v1/products';

function normalizeName(name) {
  return name.normalize('NFKC').trim().toLowerCase();
}

export const searchCatalog = {
  description: 'Look up SETARA products by name. Returns their catalog IDs, prices in IDR, and availability.',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        minLength: 1,
        description: 'Product name or part of it, such as Americano.',
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
  async execute({ query }) {
    if (typeof query !== 'string' || !query.trim()) {
      throw new TypeError('query must be a nonempty product name');
    }

    const { data } = await fetchCoreJson(catalogPath, getCoreApiOrigin());
    if (!Array.isArray(data) || !data.every((product) => product && typeof product.id === 'string' &&
        typeof product.name === 'string' && Number.isSafeInteger(product.price_idr) &&
        typeof product.is_available === 'boolean')) {
      throw new Error('Core API returned an invalid product catalog');
    }

    const searchTerm = normalizeName(query);
    const products = data
      .filter((product) => normalizeName(product.name).includes(searchTerm))
      .map(({ id, sku, name, price_idr, is_available }) => ({
        product_id: id,
        sku,
        name,
        price_idr,
        is_available,
      }));

    return { products };
  },
};
