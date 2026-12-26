import { createModels } from '@earendil-works/pi-ai/models';
import type { createAI } from 'agents/models/pi-ai';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { OPENAI_PLACEHOLDER, openAIFetch } from './openai';
import { OPENAI_MODELS, WORKERS_MODELS } from '../shared/models';

// pi-durable resolves a saved provider + id on every step. ai(id) alone constructs a model
// but doesn't add it to the SDK's bundled registry. Keep old ids resolvable for in-flight
// checkpoints too. The binding maps those to the current default before sending anything.
export function backgroundModels(ai: ReturnType<typeof createAI>, reserve: () => Promise<boolean>, serverKey?: string) {
  const catalogue = WORKERS_MODELS.map(({ id, label, contextWindow }) => ai(id, { name: label, contextWindow }));
  const previous = ['@cf/moonshotai/kimi-k2.6', '@cf/zai-org/glm-5.3-flash', '@cf/deepseek-ai/deepseek-v4-pro-0813'].map(id => ai(id));
  const getModels = () => [...catalogue, ...previous];
  const models = createModels();
  models.setProvider({ ...ai.provider, getModels, getAllModels: getModels });

  const openai = openaiProvider();
  // Send the chosen effort on every stateless request. Pi's mid-conversation
  // mode would set medium on the request and put changes in the input instead.
  const supported = openai.getModels()
    .filter(m => OPENAI_MODELS.some(o => o.id === m.id))
    .map(m => ({ ...m, compat: { ...m.compat, supportsMidConvoEffort: false } }));
  const fetch = openAIFetch(serverKey, reserve);
  const provider: typeof openai = {
    ...openai,
    getModels: () => supported,
    getAllModels: () => supported,
    auth: { apiKey: {
      name: 'Sage server',
      resolve: async () => ({ auth: { apiKey: OPENAI_PLACEHOLDER }, source: 'Sage' }),
    } },
    stream: (model, context, options) => openai.stream<'openai-responses'>(model, context, { ...options, fetch }),
    streamSimple: (model, context, options) => openai.streamSimple(model, context, { ...options, fetch }),
  };
  models.setProvider(provider);
  return models;
}
