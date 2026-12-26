import type { Store } from './store';
import { threadOf } from './comments';

export type AgentEvent = { n: number; kind: string; id: string; actor: string; at: number };
export type InboxBatch = { events: AgentEvent[]; more: boolean };

/** Keep individual threads separate. Group repeated writes to a page by the same agent. */
export function inboxItems(store: Store, events: AgentEvent[]) {
  const items = new Map<string, AgentEvent & { count: number; pageId?: string; blockId?: string }>();
  for (const event of events) {
    const { kind, id, actor } = event;
    const thread = kind === 'comment' ? threadOf(store, id) : undefined;
    const block = kind === 'block' ? store.blocks.get(id) : thread?.block;
    const pageId = kind === 'page' ? id : block?.pageId ?? thread?.pageId;
    const key = JSON.stringify([actor, thread ? 'comment' : pageId ? 'page' : kind, thread?.id ?? pageId ?? id]);
    items.set(key, { ...event, pageId, blockId: block?.id, count: (items.get(key)?.count ?? 0) + 1 });
  }
  return [...items.values()].sort((a, b) => b.n - a.n);
}

/** A device-only workspace has no server log. Use the latest surviving change per item. */
export function deviceActivity(store: Store, after: number): InboxBatch {
  const events: AgentEvent[] = [];
  for (const kind of ['page', 'block', 'comment', 'collection', 'plugin'] as const) {
    for (const e of store.map(kind).values()) {
      const actor = e.updatedBy;
      if (actor?.startsWith('agent:') && e.updatedAt > after) events.push({ kind, id: e.id, actor, at: e.updatedAt, n: e.updatedAt });
    }
  }
  events.sort((a, b) => a.n - b.n);
  return { events, more: false };
}
