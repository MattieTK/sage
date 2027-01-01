// Background agents are pages in the "Agents" collection: the page body is the agent's instructions and
// its properties say which model it runs on, when it runs, and whether it's on. Being pages, they sync,
// have history, and can be written by people, by other agents over MCP, or by the in-app agent.
import type { Block, Collection, CollectionTemplate, Field, Page } from './types';
import type { Store } from './store';
import type { Providers } from './instance';
import type { Workspace } from './workspace';
import { DEFAULT_MODEL, OPENAI_MODELS, OPENAI_REASONING, WORKERS_MODELS, openAIReasoning, type OpenAIReasoning } from './models';
import { isTimeZone, parseSchedule, type ScheduleSpec } from './schedule';

export const AGENTS_COLLECTION = 'agents';

/** field ids are fixed so the server can read an agent's settings without looking up labels */
export const AGENT_FIELDS = { via: 'agent_via', model: 'agent_model', reasoning: 'agent_reasoning', schedule: 'agent_schedule', timezone: 'agent_timezone', enabled: 'agent_enabled' } as const;

/** Unattended runs can only use credentials supplied by the deployment. */
export const BACKGROUND_MODELS = [
  ...WORKERS_MODELS,
  ...OPENAI_MODELS.map(m => ({ ...m, label: m.label + ' (server key)' })),
];
export const backgroundModelInfo = (id: unknown) => BACKGROUND_MODELS.find(m => m.id === id) ?? WORKERS_MODELS[0];
export const NO_OPENAI_SERVER_KEY = 'Background agents need an OpenAI key on the server. A browser key only works in chat. Choose a Workers AI model or ask the administrator to configure OpenAI.';
export const DEFAULT_BACKGROUND_MODEL = DEFAULT_MODEL;

export function backgroundModelProblem(model: unknown, providers?: Providers) {
  if (!providers) return;
  if (!providers.openai && !providers.workers) return 'No background models are configured. Ask the server administrator to enable Workers AI or add an OpenAI key.';
  if (backgroundModelInfo(model).provider === 'openai') return providers.openai ? undefined : NO_OPENAI_SERVER_KEY;
  if (!providers.workers) return 'Workers AI is unavailable on this server. Choose another model on the agent page.';
}

export const isAgentChoice = (collectionId: string, fieldId: string) =>
  collectionId === AGENTS_COLLECTION && (fieldId === AGENT_FIELDS.via || fieldId === AGENT_FIELDS.model || fieldId === AGENT_FIELDS.reasoning);

const modelChoices = BACKGROUND_MODELS.map(({ id, label }) => ({ id, label }));
const reasoningField: Field = {
  id: AGENT_FIELDS.reasoning, label: 'Reasoning effort', type: 'choice', icon: 'ti-brain', choices: [...OPENAI_REASONING],
};
const viaField: Field = {
  id: AGENT_FIELDS.via, label: 'Run via', type: 'choice', icon: 'ti-route',
  choices: [{ id: 'sage', label: 'Sage' }, { id: 'mcp', label: 'MCP event' }],
};
const fields: Field[] = [
  viaField,
  { id: AGENT_FIELDS.enabled, label: 'Enabled', type: 'checkbox', icon: 'ti-power' },
  { id: AGENT_FIELDS.schedule, label: 'Schedule', type: 'text', icon: 'ti-clock' },
  { id: AGENT_FIELDS.timezone, label: 'Time zone', type: 'text', icon: 'ti-world' },
  { id: AGENT_FIELDS.model, label: 'Model', type: 'choice', icon: 'ti-cpu', choices: modelChoices },
  reasoningField,
];

export const AGENT_TEMPLATE = `- Plan my day on today's journal
  - Look at what's overdue and what's due today (search \`@todo @overdue\` and \`@todo @due=today\`).
  - Add a "Plan" block to today's journal with the three most important tasks as block references.
  - Keep it short. If there's nothing due, say so in one line.
  - If today's journal already has a Plan from an earlier run, update it instead of adding another.`;

/**
 * Every new page in the Agents collection is an agent, however it's made (the + button, a table row, the
 * palette, an agent over MCP): off until someone turns it on, on a weekday schedule in the creator's time
 * zone, with example instructions to edit.
 */
const agentTemplate: CollectionTemplate = {
  icon: 'ti-robot',
  props: { [AGENT_FIELDS.via]: 'sage', [AGENT_FIELDS.enabled]: false, [AGENT_FIELDS.schedule]: 'weekdays at 8:30', [AGENT_FIELDS.timezone]: '{{timezone}}', [AGENT_FIELDS.model]: DEFAULT_BACKGROUND_MODEL },
  markdown: AGENT_TEMPLATE,
};

// Model options and template defaults used to be snapshots of the catalogue at workspace
// creation. Project the current options on read, even for offline and read-only replicas.
const collections = new WeakMap<Collection, Collection>();
const pages = new WeakMap<Page, Page>();

function currentProps(props: Record<string, unknown> | undefined) {
  if (props && !props[AGENT_FIELDS.via]) props = { ...props, [AGENT_FIELDS.via]: 'sage' };
  const id = props?.[AGENT_FIELDS.model];
  const model = backgroundModelInfo(id);
  if (id && model.id !== id) return { ...props, [AGENT_FIELDS.model]: model.id };
  if (model.provider === 'openai') {
    const effort = openAIReasoning(props?.[AGENT_FIELDS.reasoning]);
    if (props?.[AGENT_FIELDS.reasoning] !== effort) return { ...props, [AGENT_FIELDS.reasoning]: effort };
  }
  return props;
}

export function agentCollectionView(c: Collection): Collection {
  if (c.id !== AGENTS_COLLECTION) return c;
  let view = collections.get(c);
  if (!view) {
    const template = c.template;
    const modelField = c.fields?.find((f) => f.id === AGENT_FIELDS.model);
    const choices = modelChoices.map((m) => {
      const color = modelField?.choices?.find((ch) => ch.id === m.id)?.color;
      return color ? { ...m, color } : m;
    });
    const fields = (c.fields ?? []).map((f): Field => {
      if (f.id === viaField.id) return viaField;
      if (f === modelField) return { ...f, type: 'choice', many: false, choices };
      if (f.id === reasoningField.id) return { ...f, type: 'choice', many: false, choices: reasoningField.choices };
      return f;
    });
    if (!fields.some(f => f.id === viaField.id)) fields.unshift(viaField);
    if (modelField && !fields.some(f => f.id === reasoningField.id)) fields.push(reasoningField);
    view = {
      ...c,
      fields,
      template: template ? { ...template, props: currentProps(template.props) } : template,
    };
    collections.set(c, view);
  }
  return view;
}

export function agentPageView(p: Page): Page {
  if (p.collectionId !== AGENTS_COLLECTION) return p;
  let view = pages.get(p);
  if (!view) {
    const props = currentProps(p.props);
    view = props && props !== p.props ? { ...p, props } : p;
    pages.set(p, view);
  }
  return view;
}

export function ensureAgentsCollection(ws: Workspace) {
  const existing = ws.store.collections.get(AGENTS_COLLECTION);
  if (existing) {
    if (existing.deleted) {
      // Older clients could trash the whole collection. Keep its pages in
      // Trash individually so repairing the collection never revives a run.
      ws.transact(() => {
        for (const p of ws.store.pages.values()) {
          if (isAgentPage(p)) ws.updatePage(p.id, { deleted: true, trashedAt: existing.trashedAt ?? existing.updatedAt, trashedBy: existing.trashedBy });
        }
        ws.restoreCollection(existing.id);
      });
    }
    if (existing.sidebar?.display === 'hidden') ws.updateCollection(existing.id, { sidebar: { ...existing.sidebar, display: 'list' } });
    // collections made before templates existed
    if (!existing.template) ws.updateCollection(existing.id, { template: agentTemplate });
    return ws.store.collection(AGENTS_COLLECTION)!;
  }
  return ws.createCollection({
    id: AGENTS_COLLECTION,
    name: 'Agents',
    icon: 'ti-robot',
    itemName: 'Agent',
    description: 'Background agents: each page’s text is what the agent does; it runs on its schedule, or when you ask.',
    fields,
    template: agentTemplate,
    views: [{ id: 'v_agents', label: 'Agents', type: 'table', fieldIds: fields.map((f) => f.id), sortFieldId: 'title', sortDir: 'asc' }],
  });
}

/** a new background agent (from the collection's template), switched off until someone turns it on */
export function createAgent(ws: Workspace, opts: { title?: string; instructions?: string; via?: 'sage' | 'mcp' } = {}): Page {
  ensureAgentsCollection(ws);
  return ws.createPage({
    collectionId: AGENTS_COLLECTION, title: opts.title ?? 'Daily planner', markdown: opts.instructions,
    props: opts.via && {
      [AGENT_FIELDS.via]: opts.via, [AGENT_FIELDS.enabled]: false,
      ...(opts.via === 'mcp' && { [AGENT_FIELDS.schedule]: 'daily at 9am' }),
    },
  });
}

/** whether an agent's Durable Object has its settings, and if not, why */
export type AgentSetup = { ready: true } | { ready: false; reason: 'not_synced' | 'deleted' | 'not_agent' | 'error'; detail?: string };

export const viaMcp = (page: Page) => page.props?.[AGENT_FIELDS.via] === 'mcp';

export interface AgentConfig {
  /** Separately approved shared runtime, never resolved from a replica page. */
  team?: string;
  /** Personal installation with immutable published instructions. */
  linked?: boolean;
  /** Server-assigned private runtime for one set of approved permissions. */
  instance?: string;
  subscriber?: string;
  via?: 'sage' | 'mcp';
  workspaceId: string;
  agentId: string;
  name: string;
  /** Billing owner. Private installations execute as subscriber. */
  ownerId: string;
  enabled: boolean;
  schedule: string;
  spec: ScheduleSpec | null;
  timezone: string;
  model: string;
  reasoning?: OpenAIReasoning;
}

export const isAgentPage = (p: Page | undefined | null): p is Page => !!p && p.collectionId === AGENTS_COLLECTION && !p.deleted;

export function agentConfig(store: Store, workspaceId: string, page: Page, ownerId = ''): AgentConfig {
  const props = page.props ?? {};
  const timezone = String(props[AGENT_FIELDS.timezone] ?? '').trim();
  const schedule = String(props[AGENT_FIELDS.schedule] ?? '').trim();
  const model = backgroundModelInfo(props[AGENT_FIELDS.model]);
  void store;
  return {
    workspaceId,
    agentId: page.id,
    via: viaMcp(page) ? 'mcp' : 'sage',
    name: page.title || 'Agent',
    ownerId,
    enabled: props[AGENT_FIELDS.enabled] === true,
    schedule,
    spec: parseSchedule(schedule),
    timezone: isTimeZone(timezone) ? timezone : 'UTC',
    model: model.id,
    ...(model.provider === 'openai' && { reasoning: openAIReasoning(props[AGENT_FIELDS.reasoning]) }),
  };
}

/**
 * A background agent's activity as the console shows it: its transcript flattened into one item per
 * trigger, thought, model request, tool call and answer. The status poll sends a light copy (no tool
 * arguments or results, thoughts cut short); the full log of one run is fetched when someone opens it.
 */
export type AgentLogItem =
  | { id: string; at: number; kind: 'trigger'; source: 'schedule' | 'manual' | 'message'; text: string; by?: string }
  /** one model request: which model, why it stopped, how long it took and what it cost in tokens */
  | { id: string; at: number; kind: 'request'; model: string; stop: string; durationMs?: number; input: number; output: number; reasoning?: number }
  | { id: string; at: number; kind: 'thinking'; text: string; redacted?: boolean }
  | { id: string; at: number; kind: 'assistant'; text: string; error?: string }
  | {
      id: string;
      at: number;
      kind: 'tool';
      name: string;
      /** the argument that says what the call was about (a query, a page), for the one-line view */
      hint: string;
      done: boolean;
      error?: boolean;
      durationMs?: number;
      /** JSON; full log only */
      args?: string;
      /** full log only */
      result?: string;
    };

/** the light copy's items cut short (thoughts, prompts); the full log has them whole */
export const LOG_PREVIEW = 280;

export interface AgentRun {
  /** the id of its first item: the trigger, or the first step of a run whose trigger is out of the log */
  id: string;
  trigger: Extract<AgentLogItem, { kind: 'trigger' }> | null;
  steps: AgentLogItem[];
}

/** a flat log → runs, oldest first. A message that steers a run in progress starts a run of its own. */
export function groupRuns(log: readonly AgentLogItem[]): AgentRun[] {
  const runs: AgentRun[] = [];
  for (const item of log) {
    if (item.kind === 'trigger') runs.push({ id: item.id, trigger: item, steps: [] });
    else {
      if (!runs.length) runs.push({ id: item.id, trigger: null, steps: [] });
      runs[runs.length - 1].steps.push(item);
    }
  }
  return runs;
}

/** the identity an agent's edits carry: `agent:<owner>:<agent>` (`owner`: the workspace's) */
export const agentActorId = (cfg: Pick<AgentConfig, 'ownerId' | 'agentId' | 'subscriber' | 'team'>) =>
  `agent:${cfg.subscriber ?? cfg.ownerId}:${cfg.team ? 'team' : 'bg'}-${cfg.agentId}`;

/** does this block belong to an agent page (its instructions)? */
export const isAgentBlock = (store: Store, b: Block | undefined) => !!b && isAgentPage(store.page(b.pageId));
