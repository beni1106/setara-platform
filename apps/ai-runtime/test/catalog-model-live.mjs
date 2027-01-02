import assert from 'node:assert/strict';

const orderText = 'Satu Americano';

export async function runLiveCatalogTest({ runProbe, provider, quantitySource }) {
  try {
    const { modelId, ...result } = await runProbe(orderText);
    assert.equal(result.product_id, '10000000-0000-4000-8000-000000000001', 'Expected the Americano seed ID');
    assert.equal(result.quantity, 1, 'Expected the model to read satu as quantity 1');

    console.log(JSON.stringify({
      text: orderText,
      model: modelId,
      ...result,
      quantity_source: quantitySource,
    }, null, 2));
  } catch (error) {
    if (typeof error.statusCode === 'number') {
      console.error(`${provider} mengembalikan HTTP ${error.statusCode} pada tes katalog.`);
    } else {
      console.error(error.message);
    }
    process.exitCode = 1;
  }
}
