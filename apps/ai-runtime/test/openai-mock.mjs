import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV4 } from 'ai/test';

import { probeCatalogOrder } from '../src/openai-catalog-probe.mjs';

const americanoId = '10000000-0000-4000-8000-000000000001';
const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

function textResponse(order) {
  return {
    content: [{ type: 'text', text: JSON.stringify(order) }],
    finishReason: { unified: 'stop', raw: undefined },
    usage,
    warnings: [],
  };
}

test('Model tool call reads the actual catalog and receives its result', async () => {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt, tools }) => {
      calls += 1;
      if (calls === 1) {
        assert.ok(JSON.stringify(prompt).includes('Satu Americano'));
        assert.ok(tools.some(({ name }) => name === 'search_catalog'));
        return {
          content: [{
            type: 'tool-call',
            toolName: 'search_catalog',
            toolCallId: 'catalog-mock-1',
            input: JSON.stringify({ query: 'Americano' }),
          }],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage,
          warnings: [],
        };
      }
      assert.equal(calls, 2);
      assert.ok(JSON.stringify(prompt).includes(americanoId), 'Expected live catalog ID in tool feedback');
      return textResponse({ product_id: americanoId, quantity: 1 });
    },
  });

  const result = await probeCatalogOrder(model, 'Satu Americano');
  assert.deepEqual(result, {
    product_id: americanoId,
    quantity: 1,
    lookups: [{ name: 'search_catalog', input: { query: 'Americano' } }],
  });
});

test('An answer without a completed catalog lookup is rejected', async () => {
  const model = new MockLanguageModelV4({
    doGenerate: async () => textResponse({ product_id: americanoId, quantity: 1 }),
  });

  await assert.rejects(probeCatalogOrder(model, 'Satu Americano'), /did not complete a search_catalog tool call/);
});
