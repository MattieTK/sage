import { storageNamespace } from './identity';
// The browser, Worker and pi-durable registry share this list, including tool-capable models
// released after the SDK was published.
export type ModelProvider = 'workers-ai' | 'anthropic' | 'openai';

export interface ModelInfo {
  id: string;
  label: string;
  provider: ModelProvider;
  /** short note shown in the picker */
  note?: string;
}

function workersModel(id: string, label: string, contextWindow: number) {
  const context = contextWindow >= 1_000_000 ? '1M' : Math.floor(contextWindow / 1000) + 'k';
  return { id, label, contextWindow, provider: 'workers-ai' as const, note: context + ' context' };
}

export const WORKERS_MODELS = [
  workersModel('@cf/deepseek-ai/deepseek-v4.1-flash-1214', 'DeepSeek V4.1 Flash', 1_048_576),
  workersModel('@cf/thinkingmachines/inkling-2-small', 'Inkling 2 Small', 1_048_576),
  workersModel('@cf/zai-org/glm-5.3', 'GLM 5.3', 1_048_576),
  workersModel('@cf/qwen/qwen3.8-27b', 'Qwen 3.8 27B', 262_144),
  workersModel('@cf/google/gemma-4-26b-a4b-it', 'Gemma 4 26B A4B', 256_000),
  workersModel('@cf/openai/gpt-oss-120b', 'gpt-oss 120B', 128_000),
];

export const DEFAULT_MODEL = WORKERS_MODELS[0].id;

export const OPENAI_MODELS = [
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', provider: 'openai' },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', provider: 'openai' },
] as const;

// TanStack and pi both use "off" for OpenAI's "none".
export const OPENAI_REASONING = [
  { id: 'off', label: 'None' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra high' },
  { id: 'max', label: 'Max' },
] as const;
export type OpenAIReasoning = typeof OPENAI_REASONING[number]['id'];
export const openAIReasoning = (value: unknown): OpenAIReasoning => OPENAI_REASONING.find(level => level.id === value)?.id ?? 'low';

export const MODELS: ModelInfo[] = [
  ...WORKERS_MODELS,
  ...OPENAI_MODELS.map(m => ({ ...m, note: 'Your OpenAI key' })),
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', note: 'Your Anthropic key' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic', note: 'Your Anthropic key' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic', note: 'Your Anthropic key' },
];

/** header carrying a person's own Anthropic key (kept on their device; used for that request only) */
export const ANTHROPIC_KEY_HEADER = `x-${storageNamespace}-anthropic-key`;

// Use the redacted Authorization header on the session-authenticated chat route only.
export const OPENAI_AUTH_SCHEME = 'OpenAI ';

export const modelInfo = (id: string | null | undefined): ModelInfo => MODELS.find((m) => m.id === id) ?? WORKERS_MODELS[0];
export const workersModelInfo = (id: unknown) => WORKERS_MODELS.find((m) => m.id === id) ?? WORKERS_MODELS[0];
