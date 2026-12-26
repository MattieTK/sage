import { describe, expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { groupVersions, storeAt, timeline } from '../shared/history';
import { coalesceOps } from '../shared/ops';
import { pageOps, propertyLog } from '../shared/page-props';
import { Store, type EntityState } from '../shared/store';
import type { Op } from '../shared/types';
import { Workspace } from '../shared/workspace';
import { validImport } from '../shared/ops';
import { packPropertyClocks, unpackPropertyClocks } from '../worker/workspace-encryption';

const at = (n: number) => HLC.format(1700000000000, n, 'old');
const old: Op = { k: 'page', id: 'p', f: { title: 'Plan', props: { stage: 'Draft', owner: 'Ada' } }, t: at(1) };

function replica(node: string, initial?: EntityState) {
  const store = new Store();
  const writes: Op[] = [];
  const ws = new Workspace(store, new HLC(node), { id: node, name: node }, ops => writes.push(...ops));
  if (initial) store.mergeStates([initial]);
  else store.applyOps([old], 'load');
  return { ws, store, writes, props: () => store.page('p')!.props, state: () => store.state('page', 'p')! };
}

describe('page properties', () => {
  it('keeps untouched keys in an older device cache that received a new-style edit before upgrading', () => {
    const cached = replica('a', {
      k: 'page', id: 'p', f: { props: { owner: 'Ada', stage: 'Done' }, 'prop:stage': 'Done' },
      c: { props: at(3), 'prop:stage': at(3) },
    });
    expect(cached.props()).toEqual({ owner: 'Ada', stage: 'Done' });
    cached.store.applyOps([old, { ...old, t: at(2), f: { 'prop:owner': 'Bea' } }], 'remote');
    expect(cached.props()).toEqual({ owner: 'Bea', stage: 'Done' });
  });

  it('merges a clear and an unrelated change, including across a cold load and delayed delivery', () => {
    const a = replica('a'), b = replica('b');
    a.ws.setProp('p', 'stage', 'Ready');
    a.ws.setProp('p', 'stage', null);
    b.ws.setProp('p', 'owner', 'Bea');
    expect(a.writes[1].f.props).toEqual({ owner: 'Ada' }); // legacy reader
    const offline = a.state();
    a.store.mergeStates([b.state()]);
    b.store.mergeStates([offline]);
    expect(a.props()).toEqual({ owner: 'Bea' });
    expect(a.state()).toEqual(b.state());
    expect(validImport([a.state()])).toBe(true);
    const restored = replica('c', a.state());
    restored.store.applyOps([...a.writes.reverse(), old, ...b.writes], 'remote');
    expect(restored.state()).toEqual(a.state());
  });

  it('keeps a single winner for the same key and guards undo against a newer edit', () => {
    const a = replica('a'), b = replica('b');
    a.ws.setProp('p', 'stage', 'Ready');
    b.store.applyOps(a.writes, 'remote');
    b.ws.setProp('p', 'stage', 'Published');
    a.store.applyOps(b.writes, 'remote');
    expect(a.ws.undo()).toBe(false);
    expect(a.props().stage).toBe('Published');
    expect(a.state()).toEqual(b.state());
  });

  it('undo, redo and selective revert leave another writer’s property alone', () => {
    const a = replica('a'), b = replica('b');
    const { change } = a.ws.record(() => a.ws.writeRaw('page', 'p', { props: { stage: 'Done', owner: 'Ada' } }));
    b.store.applyOps(a.writes, 'remote');
    b.ws.setProp('p', 'owner', 'Bea');
    a.store.applyOps(b.writes, 'remote');
    expect(a.ws.undo()).toBe(true);
    expect(a.props()).toEqual({ owner: 'Bea', stage: 'Draft' });
    expect(a.ws.redo()).toBe(true);
    expect(a.props()).toEqual({ owner: 'Bea', stage: 'Done' });
    expect(a.ws.revert(change!)).toBe(1);
    expect(a.props()).toEqual({ owner: 'Bea', stage: 'Draft' });
  });

  it('honours a legacy replacement between edits in every delivery order', () => {
    const edits = [
      { ...old, t: at(2), f: { 'prop:owner': 'Bob', props: { owner: 'Bob', stage: 'Draft' } } },
      { ...old, t: at(3), f: { props: { area: 'A' } } },
      { ...old, t: at(4), f: { 'prop:stage': 'Done', props: { owner: 'Ada', stage: 'Done' } } },
    ];
    const a = replica('a'), b = replica('b');
    a.store.applyOps(edits, 'remote');
    b.store.applyOps(edits.reverse(), 'remote');
    expect(a.props()).toEqual({ area: 'A', stage: 'Done' });
    expect(b.state()).toEqual(a.state());
    expect(replica('c', b.state()).state()).toEqual(a.state());
  });

  it('coalesces independently, preserving the legacy baseline and keeping labels inside sealed data', () => {
    const a = replica('a');
    a.ws.setProp('p', 'private:label', ['one']);
    a.ws.setProp('p', 'owner', 'Bea');
    a.ws.setProp('p', 'private:label', ['two']);
    const b = new Store();
    b.applyOps(coalesceOps([{ ...old, a: 'a' }, ...a.writes]).reverse(), 'remote');
    expect(b.state('page', 'p')).toEqual(a.state());
    const disk = packPropertyClocks(a.state());
    expect(JSON.stringify(disk.c)).not.toContain('private:label');
    expect(unpackPropertyClocks(JSON.parse(JSON.stringify(disk)))).toEqual(a.state());
  });

  it('replays history by property even if an offline edit arrived after a newer edit', () => {
    const ops = [
      old,
      { ...old, t: at(3), f: { 'prop:owner': 'Bob', props: { owner: 'Bob', stage: 'Draft' } } },
      { ...old, t: at(2), f: { 'prop:stage': 'Done', props: { owner: 'Ada', stage: 'Done' } } },
    ];
    const versions = groupVersions(ops.map(({ k, id, f, t }, i) => ({
      kind: k, id, fields: JSON.stringify(f), t, actor: i === 2 ? 'b' : 'a', at: i,
    })));
    expect(timeline('p', versions)).toHaveLength(2);
    expect(storeAt(versions, 0).page('p')!.props).toEqual({ stage: 'Draft', owner: 'Bob' });
    expect(storeAt(versions, 1).page('p')!.props).toEqual({ stage: 'Done', owner: 'Bob' });
    const replay = propertyLog();
    expect(ops.map(op => replay(op.k, op.id, op.f, op.t))).toEqual([
      { title: 'Plan', 'prop:stage': 'Draft', 'prop:owner': 'Ada' },
      { 'prop:owner': 'Bob' },
      { 'prop:stage': 'Done' },
    ]);
  });

  it('preserves separate clocks when broadcasting an imported snapshot', () => {
    const a = replica('a');
    a.ws.setProp('p', 'stage', null);
    a.ws.setProp('p', 'owner', 'Bea');
    a.ws.writeRaw('page', 'p', { title: 'Updated' });
    const b = new Store();
    b.applyOps(pageOps(a.state(), 'a').reverse(), 'remote');
    expect(b.state('page', 'p')).toEqual(a.state());
  });

  it('converges when clock correction re-dates both the page creation and subsequent edits', () => {
    const a = replica('a');
    a.ws.setProp('p', 'stage', null);
    a.ws.setProp('p', 'owner', 'Bea');
    const { ops } = a.store.redate(0, () => at(4));
    const b = new Store();
    b.applyOps(ops, 'remote');
    expect(b.page('p')!.props).toEqual({ owner: 'Bea' });
    expect(b.state('page', 'p')).toEqual(a.state());
  });
});
