import { createOpenAI } from '@ai-sdk/openai';

export function createOpenAIModel() {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY belum diisi di .env AI Runtime.');
  }

  const modelId = process.env.OPENAI_MODEL?.trim() || 'gpt-5.4-mini';
  return createOpenAI({ apiKey }).responses(modelId);
}
