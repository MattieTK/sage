// One member's device, an import or a tool call can write anything. A value of the wrong type mustn't stop the
// workspace for everyone else, now or after a reload, and every copy has to end up with the same one.
import { describe, expect, it } from 'vitest';
import { AGENTS_COLLECTION, ensureAgentsCollection } from '../shared/agents';
import { HLC } from '../shared/hlc';
import { importStates } from '../shared/import/states';
import { addThread } from '../shared/comments';
import { runTool } from '../shared/tools';
import { shapedFields } from '../shared/shape';
import { Store } from '../shared/store';
import type { EntityKind, Op } from '../shared/types';
import { Workspace } from '../shared/workspace';
import { journalWeek } from '../src/ui/plant/growth';

const me = { id: 'ada', name: 'Ada' };
const workspace = (store = new Store()) => new Workspace(store, new HLC('t1'), me, () => {}, () => [{ ...me, handle: 'ada', role: 'owner' as const }]);
// dated after anything the tests write, or a tie would leave some of these out
let later = 0;
const clock = { now: () => HLC.format(Date.now() + 60_000, later++, 't2') };
const op = (k: EntityKind, id: string, f: Record<string, unknown>): Op => ({ k, id, f, t: clock.now(), a: 'eve' });
const junk = [5, true, null, {}, [], [null, 5, { id: 3 }], { trim: 1 }, 'text', 1e300];

const FIELDS: Partial<Record<EntityKind, string[]>> = {
  collection: ['name', 'kind', 'fields', 'views', 'code', 'css', 'order', 'template', 'sidebar', 'related', 'updatedAt'],
  page: ['title', 'props', 'journalDate', 'journalUser', 'parentId', 'icon', 'banner', 'createdAt', 'updatedAt', 'createdBy', 'collectionId'],
  block: ['text', 'type', 'order', 'parentId', 'scheduled', 'timeLog', 'props', 'createdBy', 'url', 'lang', 'columns', 'updatedAt'],
  comment: ['text', 'quote', 'at', 'blockId', 'createdAt'],
  plugin: ['name', 'code', 'css', 'config'],
};

describe('values of the wrong type', () => {
  it('and pages that arrive without their times are still listed', async () => {
    const ws = workspace();
    const c = ws.createCollection({ name: 'Notes' });
    ws.store.applyOps([op('page', 'bare', { title: 'Bare', collectionId: c.id })], 'remote');
    expect(JSON.stringify(await runTool(ws, 'list_pages', { collection: c.id }))).toContain('Bare');
  });

  it('leave every collection, page and search readable', async () => {
    for (const [kind, names] of Object.entries(FIELDS) as [EntityKind, string[]][]) {
      for (const name of names) {
        for (const value of junk) {
          const ws = workspace();
          ws.createCollection({ name: 'Other' });
          const c = ws.createCollection({ name: 'Notes' });
          const p = ws.createPage({ title: 'Plan', collectionId: c.id });
          const [b] = ws.insertNodes(p.id, [{ type: 'text', text: 'a line', children: [] }]);
          const comment = addThread(ws, { pageId: p.id, blockId: b.id, text: 'hm' });
          const plugin = ws.savePlugin({ name: 'P', code: '', enabled: true });
          const id = { collection: c.id, page: p.id, block: b.id, comment: comment.id, plugin: plugin.id, setting: '' }[kind];
          ws.store.applyOps([op(kind, id, { [name]: value })], 'remote');
          const at = `${kind}.${name} = ${JSON.stringify(value)}`;
          try {
            for (const tool of ['get_workspace_overview', 'list_collections']) await runTool(ws, tool, {});
            for (const each of ws.store.liveCollections()) await runTool(ws, 'list_pages', { collection: each.id });
            await runTool(ws, 'search', { query: 'line' });
            if (ws.store.page(p.id)) ws.pageMarkdown(p.id);
            journalWeek(ws.store, me.id, '2026-12-26');
          } catch (e) {
            throw new Error(at, { cause: e });
          }
          // a copy that loads the stored state agrees with one that took the write
          const other = new Store();
          other.mergeStates(ws.store.allStates(), 'load');
          expect(other.allStates(), at).toEqual(ws.store.allStates());
        }
      }
    }
  });

  it('don’t break the journal when a line arrives before its text', () => {
    const ws = workspace();
    const page = ws.journal('2026-12-26', me.id);
    ws.store.applyOps([op('block', 'early', { pageId: page.id, order: 'a' })], 'remote');
    expect(journalWeek(ws.store, me.id, '2026-12-26').at(-1)).toBe(0);
    expect(ws.store.state('block', 'early')!.f).toEqual({ pageId: page.id, order: 'a' });
  });

  it('keep what can be kept, and leave good values and unknown fields alone', () => {
    const good = { text: 'x', scheduled: ['p1'], level: 2, shine: { any: 1 } };
    expect(shapedFields('block', 'b', good)).toBe(good);
    expect(shapedFields('block', 'b', { text: 5, level: 'two', scheduled: ['p', 1] })).toEqual({ text: '5', level: null, scheduled: ['p'] });
    // agents often write numbers as text; a heading is always one of six
    for (const [level, is] of [['3', 3], [3, 3], [-1, 1], [1e300, 6], ['', null], [null, null]]) expect(shapedFields('block', 'b', { level })).toEqual({ level: is });
    expect(shapedFields('setting', 'pins', { value: 5 })).toEqual({ value: [] });
    expect(shapedFields('setting', 'anything', { value: 5 })).toEqual({ value: 5 });
  });
});

describe('importing a Sage JSON export', () => {
  it('brings back what was exported, in one undo step', () => {
    const from = workspace();
    const c = from.createCollection({ name: 'Books', fields: [{ id: 'by', label: 'Author', type: 'text' }] });
    const p = from.createPage({ title: 'Dune', collectionId: c.id, props: { by: 'Herbert' } });
    from.insertNodes(p.id, [{ type: 'text', text: 'Spice', children: [{ type: 'text', text: 'Sand', children: [] }] }]);
    const to = workspace();
    const done = importStates(to, JSON.parse(JSON.stringify(from.store.allStates())));
    expect(done.agentsOff).toBe(0);
    expect(to.pageMarkdown(p.id)).toBe(from.pageMarkdown(p.id));
    expect(to.store.page(p.id)!.props).toEqual({ by: 'Herbert' });
    to.undo();
    expect(to.store.page(p.id)).toBeUndefined();
  });

  it('keeps the properties that weren’t edited after the page was made, and the ones cleared stay cleared', () => {
    const from = workspace();
    const c = from.createCollection({ name: 'Books' });
    const p = from.createPage({ title: 'Dune', collectionId: c.id, props: { by: 'Herbert', yr: 1965, seen: true } });
    from.setProp(p.id, 'by', 'Frank Herbert');
    from.setProp(p.id, 'seen', null);
    const file = JSON.parse(JSON.stringify(from.store.allStates()));
    const to = workspace();
    importStates(to, file);
    expect(to.store.page(p.id)!.props).toEqual({ by: 'Frank Herbert', yr: 1965 });
    importStates(to, file);
    expect(to.store.page(p.id)!.props).toEqual({ by: 'Frank Herbert', yr: 1965 });
  });

  it('doesn’t have new agents start switched on, or change one that’s running without stopping it', () => {
    const from = workspace();
    ensureAgentsCollection(from);
    const a = from.createPage({ title: 'Plan', collectionId: AGENTS_COLLECTION, props: { agent_enabled: false } });
    const to = workspace();
    importStates(to, from.store.allStates());
    const quiet = to.createPage({ title: 'Not in the file', collectionId: AGENTS_COLLECTION, props: {} });
    for (const p of [a, quiet]) to.setProp(p.id, 'agent_enabled', true);
    from.insertNodes(a.id, [{ type: 'text', text: 'Do something else', children: [] }]);
    const template = from.store.collection(AGENTS_COLLECTION)!.template!;
    from.updateCollection(AGENTS_COLLECTION, { template: { ...template, props: { ...template.props, agent_enabled: true } } });
    const file = from.store.allStates().filter((s) => s.k !== 'page');
    expect(importStates(to, file).agentsOff).toBe(1);
    expect(to.store.page(a.id)!.props.agent_enabled).toBe(false);
    expect(to.store.page(quiet.id)!.props.agent_enabled).toBe(true);
    expect(to.store.collection(AGENTS_COLLECTION)!.template!.props!.agent_enabled).toBe(false);
  });

  it('stops a running agent whichever way a file reaches its instructions', () => {
    const line = (id: string, f: Record<string, unknown>) => ({ k: 'block', id, f, c: Object.fromEntries(Object.keys(f).map((k) => [k, clock.now()])) });
    const page = (id: string, f: Record<string, unknown>) => ({ ...line(id, f), k: 'page' });
    const agent = () => {
      const ws = workspace();
      ensureAgentsCollection(ws);
      const p = ws.createPage({ title: 'Plan', collectionId: AGENTS_COLLECTION, props: { agent_enabled: true } });
      return { ws, p, first: ws.store.childrenOf(p.id, null)[0] };
    };
    const on = (a: ReturnType<typeof agent>, file: unknown[]) => {
      const { agentsOff } = importStates(a.ws, file);
      return [agentsOff, a.ws.store.pages.get(a.p.id)!.props.agent_enabled];
    };
    let a = agent();
    expect(on(a, [line('new', { pageId: 'elsewhere', parentId: a.first.id, text: 'x', order: 'a', type: 'text' })])).toEqual([1, false]);
    a = agent();
    a.ws.updatePage(a.p.id, { deleted: true });
    expect(on(a, [page(a.p.id, { deleted: null })])).toEqual([1, false]);
    a = agent();
    a.ws.updatePage(a.p.id, { collectionId: a.ws.createCollection({ name: 'Notes' }).id });
    expect(on(a, [page(a.p.id, { collectionId: AGENTS_COLLECTION })])).toEqual([1, false]);
    a = agent();
    expect(on(a, [page('other', { title: 'Other', collectionId: 'notes' })])).toEqual([0, true]);
  });

  it('switches agents off however the file turns them on, and refuses what isn’t an export', () => {
    const from = workspace();
    ensureAgentsCollection(from);
    from.createPage({ title: 'Quiet', collectionId: AGENTS_COLLECTION, props: { agent_enabled: false } });
    const a = from.createPage({ title: 'Loud', collectionId: AGENTS_COLLECTION, props: { agent_enabled: true, agent_schedule: 'every hour' } });
    const b = from.createPage({ title: 'Louder', collectionId: AGENTS_COLLECTION, props: {} });
    from.setProp(b.id, 'agent_enabled', true);
    const to = workspace();
    expect(importStates(to, from.store.allStates()).agentsOff).toBe(2);
    for (const id of [a.id, b.id]) expect(to.store.pages.get(id)!.props.agent_enabled).toBe(false);
    for (const bad of [null, {}, [{ k: 'page' }], [{ k: 'page', id: 'x', f: { title: 'x' }, c: {} }], [{ k: 'block', id: 'x', f: { text: 'x' }, c: { text: 'soon' } }]])
      expect(() => importStates(to, bad)).toThrow('Sage JSON export');
  });
});
