import { generateText, isStepCount, jsonSchema, Output, tool } from 'ai';

import { validateCatalogProbe } from './catalog-probe-result.mjs';
import { searchCatalog } from './catalog-tool.mjs';

export { createOpenAIModel } from './openai-model.mjs';

const catalogToolName = 'search_catalog';
const orderProbeSchema = jsonSchema({
  type: 'object',
  properties: {
    product_id: { type: ['string', 'null'] },
    quantity: { type: ['integer', 'null'] },
  },
  required: ['product_id', 'quantity'],
  additionalProperties: false,
});

const tools = {
  [catalogToolName]: tool({
    description: searchCatalog.description,
    inputSchema: jsonSchema(searchCatalog.inputSchema),
    execute: searchCatalog.execute,
  }),
};

export async function probeCatalogOrder(model, orderText) {
  const result = await generateText({
    model,
    instructions: [
      'This is a read-only diagnostic for a single Indonesian catalog order.',
      'Use search_catalog with the product name from the order to obtain its current catalog ID.',
      'Read the quantity from the customer text, including a number spelled in Indonesian.',
      'Use null for a product ID or quantity that cannot be established. Never invent a product ID.',
    ].join(' '),
    prompt: orderText,
    tools,
    stopWhen: isStepCount(2),
    output: Output.object({ name: 'catalog_order_probe', schema: orderProbeSchema }),
    maxOutputTokens: 768,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(45000),
    providerOptions: { openai: { parallelToolCalls: false, store: false } },
  });

  const lookups = result.steps.flatMap((step) => step.toolResults)
    .filter(({ toolName }) => toolName === catalogToolName);
  return validateCatalogProbe(lookups.length ? result.output : null, lookups);
}
