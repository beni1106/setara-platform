import { fetchCoreJson, getCoreApiOrigin } from './core-api.mjs';

const catalogPath = '/api/v1/products';

function normalizeName(name) {
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

async function loadCatalog() {
  const { data } = await fetchCoreJson(catalogPath, getCoreApiOrigin());
  if (!Array.isArray(data) || !data.every((product) => product && typeof product.id === 'string' &&
      typeof product.name === 'string' && Number.isSafeInteger(product.price_idr) &&
      typeof product.is_available === 'boolean')) {
    throw new Error('Core API returned an invalid product catalog');
  }
  return data;
}

function isOneEditAway(left, right) {
  if (Math.abs(left.length - right.length) > 1 || left === right) return false;
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;
  let start = 0;
  while (shorter[start] === longer[start]) start++;
  if (shorter.length < longer.length) return shorter.slice(start) === longer.slice(start + 1);
  if (shorter.slice(start + 1) === longer.slice(start + 1)) return true;
  return shorter[start] === longer[start + 1] && shorter[start + 1] === longer[start] &&
    shorter.slice(start + 2) === longer.slice(start + 2);
}

/** Checks literal menu mentions before a model can substitute a different item. */
export async function inspectCatalogRequest(text) {
  const products = await loadCatalog();
  const normalized = normalizeName(text);
  const words = normalized.split(' ');
  const padded = ` ${normalized} `;
  const named = products.filter(product => {
    const name = normalizeName(product.name);
    return name && padded.includes(` ${name} `);
  });
  if (named.length) {
    // Longer names win when a name is contained inside another matching menu name.
    const unavailable = named.filter(product => {
      if (product.is_available) return false;
      const name = normalizeName(product.name);
      return !named.some(other => {
        const longerName = normalizeName(other.name);
        return longerName.length > name.length && ` ${longerName} `.includes(` ${name} `);
      });
    });
    return { unavailable: unavailable.map(product => product.name), suggestions: [] };
  }
  const suggestions = products.filter(product => {
    if (!product.is_available) return false;
    const name = normalizeName(product.name);
    if (name.length < 7) return false;
    const wordCount = name.split(' ').length;
    return words.some((_, index) => index + wordCount <= words.length &&
      isOneEditAway(words.slice(index, index + wordCount).join(' '), name));
  });
  return { unavailable: [], suggestions: suggestions.slice(0, 3).map(product => product.name) };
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

    const searchTerm = normalizeName(query);
    if (!searchTerm) return { products: [] };
    const paddedQuery = ` ${searchTerm} `;
    const products = (await loadCatalog())
      .filter((product) => {
        const name = normalizeName(product.name);
        return name && (name.includes(searchTerm) || paddedQuery.includes(` ${name} `));
      })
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
