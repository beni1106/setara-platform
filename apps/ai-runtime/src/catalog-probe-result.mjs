export function validateCatalogProbe(order, lookups) {
  if (lookups.length === 0) {
    throw new Error('Model did not complete a search_catalog tool call.');
  }

  const matchedProduct = lookups.flatMap(({ output }) => output.products)
    .find((product) => product.product_id === order?.product_id);
  if (!matchedProduct?.is_available) {
    throw new Error('Model did not select an available product ID returned by search_catalog.');
  }
  if (!Number.isSafeInteger(order.quantity) || order.quantity < 1) {
    throw new Error('Model did not return a positive integer quantity.');
  }

  return {
    product_id: order.product_id,
    quantity: order.quantity,
    lookups: lookups.map(({ toolName, input }) => ({ name: toolName, input })),
  };
}
