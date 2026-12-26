import { storageNamespace } from '../../shared/identity';
export const AI_KEY = typeof location !== 'undefined' && location.hostname === 'sage.tk.gg' ? 'sage.public.ai.key' : `${storageNamespace}.ai.key`;
export const AI_REASONING = `${storageNamespace}.ai.openai.reasoning`;
export const AI_MODEL = `${storageNamespace}.ai.model`;
export const openAIKeySlot = (userId: string) => AI_KEY + '.openai.' + userId;

export const anthropicKeySlot = (userId: string) => AI_KEY + '.anthropic.' + userId;

export function forgetKeys(userId: string) {
  localStorage.removeItem(openAIKeySlot(userId));
  localStorage.removeItem(anthropicKeySlot(userId));
  localStorage.removeItem(AI_KEY); // Legacy Claude keys have no authenticated owner.
}
