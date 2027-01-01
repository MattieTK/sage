import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Op } from '../shared/types';
import { groupVersions, restoreWrites, storeAt, textDelta, timeline, versionView, VERSION_GAP, type LoggedOp } from '../shared/history';

/** a workspace whose ops are logged the way the Durable Object logs them, at a clock the test moves */
function logged() {
  const log: LoggedOp[] = [];
  let now = Date.UTC(2026, 9, 27, 9, 0);
  let actor = 'u1';
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, (ops: Op[]) => {
    for (const op of ops) log.push({ kind: op.k, id: op.id, fields: JSON.stringify(op.f), t: op.t, actor: op.a ?? actor, at: now });
  });
  return {
    store,
    ws,
    log,
    later: (ms: number) => (now += ms),
    as: (id: string) => {
      actor = id;
      ws.actor = { id, name: id };
    },
  };
}

const texts = (s: Store, pageId: string) => s.flatten(pageId).map((r) => r.block.text);

describe('page history', () => {
  it('groups ops into versions by pause and by hand, and rebuilds the page after each', () => {
    const { ws, log, later, as } = logged();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Plan' });
    const a = ws.createBlock({ pageId: p.id }, { text: 'a' });
    // typing in one line is many ops, but one patch
    for (const t of ['ap', 'app', 'apple']) ws.updateBlock(a.id, { text: t });
    later(VERSION_GAP + 1);
    const b = ws.createBlock({ pageId: p.id }, { text: 'banana' });
    as('agent:u1:claude');
    later(1000);
    ws.updateBlock(b.id, { text: 'blueberry' });
    ws.deleteBlock(a.id);

    const pageOps = log.filter((r) => r.kind === 'page' ? r.id === p.id : r.kind === 'block');
    const versions = groupVersions(pageOps);
    expect(versions.map((v) => v.actor)).toEqual(['u1', 'u1', 'agent:u1:claude']);
    expect(versions[0].patches.filter((x) => x.k === 'block')).toHaveLength(1);
    expect(texts(storeAt(versions, 0), p.id)).toEqual(['apple']);
    expect(texts(storeAt(versions, 1), p.id)).toEqual(['apple', 'banana']);
    expect(texts(storeAt(versions, 2), p.id)).toEqual(['blueberry']);

    const steps = timeline(p.id, versions);
    expect(steps.map((s) => s.change)).toEqual([
      { added: 1, removed: 0, edited: 0, tasks: 0, moved: 0, restyled: 0, page: [], chars: 5 + 4, created: true },
      { added: 1, removed: 0, edited: 0, tasks: 0, moved: 0, restyled: 0, page: [], chars: 6 },
      { added: 0, removed: 1, edited: 1, tasks: 0, moved: 0, restyled: 0, page: [], chars: textDelta('banana', 'blueberry') + 5 },
    ]);
    expect(steps[2].size).toBeGreaterThan(steps[1].size);

    // the agent's version: one line edited, one deleted (shown struck out where it was)
    const v = versionView(p.id, versions, 2, 1, { showRemoved: true });
    expect(v.edited.get(b.id)).toBe('banana');
    expect([...v.removed]).toEqual([a.id]);
    expect(texts(v.store, p.id)).toEqual(['apple', 'blueberry']);
  });

  it('leaves out versions that changed nothing you can see', () => {
    const { ws, log, later } = logged();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Plan' });
    const a = ws.createBlock({ pageId: p.id }, { text: 'a' });
    ws.createBlock({ pageId: p.id, parentId: a.id }, { text: 'child' });
    later(VERSION_GAP + 1);
    ws.updateBlock(a.id, { collapsed: true });
    later(VERSION_GAP + 1);
    ws.updateBlock(a.id, { text: 'a!' });
    const versions = groupVersions(log);
    expect(versions).toHaveLength(3);
    expect(timeline(p.id, versions).map((s) => s.index)).toEqual([0, 2]);
  });

  it('restores a version in writes that undo as one step', () => {
    const { ws, store, log, later } = logged();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Plan' });
    const a = ws.createBlock({ pageId: p.id }, { text: 'keep' });
    const t = ws.createBlock({ pageId: p.id }, { text: 'task', type: 'task', status: 'todo' });
    later(VERSION_GAP + 1);
    ws.renamePage(p.id, 'Plan B');
    ws.updateBlock(a.id, { text: 'changed' });
    ws.setTaskStatus(t.id, 'done');
    ws.createBlock({ pageId: p.id }, { text: 'new' });
    ws.deleteBlock(t.id);

    const versions = groupVersions(log);
    const { page, blocks } = restoreWrites(p.id, storeAt(versions, 0), store);
    expect(page).toEqual({ title: 'Plan' });
    ws.transact(() => {
      if (page) ws.updatePage(p.id, page);
      for (const b of blocks) ws.writeRaw('block', b.id, b.f);
    }, 'restore');
    expect(store.page(p.id)?.title).toBe('Plan');
    expect(texts(store, p.id)).toEqual(['keep', 'task']);
    expect(store.block(t.id)?.status).toBe('todo');
    expect(store.block(t.id)?.closedAt ?? null).toBeNull();
    ws.undo();
    expect(store.page(p.id)?.title).toBe('Plan B');
    expect(texts(store, p.id)).toEqual(['changed', 'new']);
  });
});
