// What the always-loaded UI needs to know about the in-app agent: the conversation's state and the chat
// mode. It stays apart from agent.ts, which brings the AI SDK and the tool registry, so those load with the
// agent panel (or on the first message) instead of with the app.
import { storageNamespace } from '../../shared/identity';
import { Observable } from '../client/observable';
import type { AgentSelection } from './draft';

export const chatModes = ['read', 'suggest', 'edit'] as const;
export type ChatMode = typeof chatModes[number];

const key = `${storageNamespace}.ai.chatMode`;
export function savedMode(): ChatMode {
  const value = localStorage.getItem(key);
  if (value === null || value === 'edit') return 'edit';
  return value === 'suggest' ? 'suggest' : 'read';
}

export function saveMode(mode: ChatMode) {
  localStorage.setItem(key, mode);
}

export function narrower(a: ChatMode, b: ChatMode) {
  return chatModes.indexOf(a) < chatModes.indexOf(b) ? a : b;
}

export type ChatItem =
  | { kind: 'user'; text: string; selection?: AgentSelection }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; done: boolean; result?: string; error?: boolean }
  | { kind: 'error'; text: string };

/** why the last request didn't get an answer, and so what the panel offers: retry, a key, sign in */
export interface AgentProblem {
  code: 'offline' | 'signin' | 'key_required' | 'model_unavailable' | 'ai_quota' | 'error';
  text: string;
  /** the message never left this device (it's still in the input): recovering means sending it, not retrying */
  unsent?: boolean;
}

export interface AgentState {
  items: ChatItem[];
  mode: ChatMode;
  busy: boolean;
  lastMode: ChatMode;
  problem: AgentProblem | null;
}

export const agentState = new Observable<AgentState>({ items: [], mode: savedMode(), busy: false, lastMode: 'read', problem: null });
