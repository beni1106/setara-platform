import { createOpenAIModel, probeCatalogOrder } from '../src/openai-catalog-probe.mjs';
import { runLiveCatalogTest } from './catalog-model-live.mjs';

await runLiveCatalogTest({
  async runProbe(orderText) {
    const model = createOpenAIModel();
    return { modelId: model.modelId, ...await probeCatalogOrder(model, orderText) };
  },
  provider: 'OpenAI API',
  quantitySource: 'openai_response',
});
