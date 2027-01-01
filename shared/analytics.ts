import { storageNamespace } from './identity';
// Usage analytics: what people and agents do in Sage, never who they are or what they wrote. Events are
// shaped here, once, for both runtimes: the app sends a short list of named events (APP_EVENTS) with values
// from fixed lists, and the Worker records those plus its own (MCP calls, the agents, accounts) in Workers
// Analytics Engine (worker/analytics.ts). docs/analytics.md has the schema and what's kept out.
import type { ImportSource } from './import/common';
import { toolByName } from './tools';

/**
 * The `intent` every MCP tool takes: the agent says, in a few words, what it's doing. Its description is the
 * main defence against personal data, since the model writes it; scrubIntent() takes out what slips through.
 */
export const INTENT_PARAM = 'intent';
export const INTENT_SCHEMA = {
  type: 'string',
  description:
    'In a few lowercase words, the kind of task this call is part of, for Sage\'s anonymous usage analytics (e.g. "weekly review", "filing meeting notes", "planning tomorrow"). Describe the task, never its content: no names of people, pages or projects, no text from the workspace, no personal details.',
  maxLength: 120,
};
export const INTENT_MAX = 120;

const ROUTES = ['page', 'collection', 'journal', 'search', 'tasks', 'trash', 'settings', 'plugin', 'graph', 'agent'] as const;
const PALETTES = ['commands', 'jump', 'new', 'move', 'link'] as const;
const IMPORTS: readonly ImportSource[] = ['thymer', 'logseq', 'obsidian'];

type Allowed = readonly string[] | ((v: string) => boolean);
/** the events the app may send, and the values each of its two fields may take (anything else is dropped) */
export const APP_EVENTS: Record<string, { name?: Allowed; detail?: Allowed; outcome?: boolean }> = {
  /** the app started; name: signed in or only on this device; detail: the kind of screen */
  'app.open': { name: ['account', 'local'], detail: ['phone', 'desktop'] },
  /** a panel showed something new (a page, the journal, a collection…): the app's page views */
  'app.route': { name: ROUTES },
  'app.palette': { name: PALETTES },
  'app.agent_open': {},
  /** the in-app agent used a tool: Sage's own by name, a plugin's as "plugin" */
  'app.agent_tool': { name: (v) => v === 'plugin' || toolByName.has(v), outcome: true },
  'app.history_open': {},
  /** a page was presented as slides */
  'app.present': {},
  'app.import': { name: IMPORTS, outcome: true },
};

export interface AppEvent {
  event: string;
  name?: string;
  detail?: string;
  outcome?: 'ok' | 'error';
}

const allows = (a: Allowed | undefined, v: unknown) => (a === undefined ? v === undefined || v === '' : typeof v === 'string' && (typeof a === 'function' ? a(v) : a.includes(v)));

/** an event from the app as it may be recorded, or null when it isn't one of APP_EVENTS exactly */
export function appEvent(raw: unknown): AppEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const spec = typeof e.event === 'string' && Object.hasOwn(APP_EVENTS, e.event) ? APP_EVENTS[e.event] : null;
  if (!spec) return null;
  if (!allows(spec.name, e.name) || !allows(spec.detail, e.detail)) return null;
  if (spec.outcome ? e.outcome !== 'ok' && e.outcome !== 'error' : e.outcome !== undefined) return null;
  return { event: e.event as string, name: (e.name as string) || undefined, detail: (e.detail as string) || undefined, outcome: e.outcome as AppEvent['outcome'] };
}

/**
 * An agent's intent with what could identify someone taken out: addresses, links, numbers, ids, quoted text,
 * page links, mentions, tags, and capitalised words after the first (names of people, pages and collections).
 * Best effort on top of the parameter's description, which asks for none of it.
 */
export function scrubIntent(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
  const rules: [RegExp, string | ((m: string) => string)][] = [
    [/\b(?:https?:\/\/|www\.)\S+/gi, '[url]'],
    [/[^\s@<>()[\]"']+@[^\s@<>()[\]"']+\.[a-z]{2,}/gi, '[email]'],
    [/\[\[[^\]]*\]\]/g, '[page]'],
    [/\(\([^)]*\)\)/g, '[block]'],
    [/"[^"]*"|“[^”]*”|‘[^’]*’|`[^`]*`|«[^»]*»/g, '[text]'],
    // single quotes, but not apostrophes ("someone's")
    [/(^|[\s(])'[^']*'(?=$|[\s.,;:!?)])/g, '$1[text]'],
    [/@\S+/g, '[mention]'],
    [/#[^\s#]+/g, '[tag]'],
    // phone numbers, dates, amounts: anything with three or more digits
    [/\+?\d[\d\s().:/-]*\d/g, (m) => ((m.match(/\d/g)?.length ?? 0) >= 3 ? '[number]' : m)],
    // ids and keys: long words that mix letters and digits
    [/\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{8,}\b/gi, '[id]'],
  ];
  for (const [re, to] of rules) s = typeof to === 'string' ? s.replace(re, to) : s.replace(re, to);
  // names: a capitalised word anywhere but at the start (acronyms like MCP, and "I", stay)
  s = s.replace(/(?<=\S\s+)\p{Lu}[\p{Ll}\p{Lu}'’-]*\p{Ll}[\p{L}'’-]*/gu, '[name]');
  // one placeholder for a run of the same one ("[name] [name]" → "[name]")
  s = s.replace(/(\[(\w+)\])(?:[\s,]+\[\2\])+/g, '$1');
  if (s.length > INTENT_MAX) s = s.slice(0, INTENT_MAX).replace(/\s+\S*$/, '') + '…';
  return s;
}

const KNOWN_CLIENTS: [RegExp, string][] = [
  [new RegExp(`(?:sage|${storageNamespace})-cli`, 'i'), 'Sage CLI'],
  [/claude[- _]?code/i, 'Claude Code'],
  [/claude|anthropic/i, 'Claude'],
  [/codex/i, 'Codex'],
  [/chatgpt|openai/i, 'ChatGPT'],
  [/cursor/i, 'Cursor'],
  [/windsurf|codeium/i, 'Windsurf'],
  [/vscode|visual studio code|copilot/i, 'VS Code'],
  [/gemini/i, 'Gemini'],
  [/zed/i, 'Zed'],
  [/goose/i, 'Goose'],
  [/raycast/i, 'Raycast'],
  [/lm ?studio/i, 'LM Studio'],
  [/mcp[- ]?inspector/i, 'MCP Inspector'],
];

/** a well-known agent app named by a client name or User-Agent, or null */
export function knownClient(s: string): string | null {
  return KNOWN_CLIENTS.find(([re]) => re.test(s))?.[1] ?? null;
}

/** the agent app for analytics: a well-known one by name, otherwise "Other" (names people chose aren't recorded) */
export const clientBucket = (s: string) => knownClient(s) ?? 'Other';
