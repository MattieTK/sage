import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { coalesceOps } from '../shared/ops';
import type { Op } from '../shared/types';

/** a workspace whose writes are recorded, as the client's outbox records them */
function recording() {
  const ops: Op[] = [];
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, (o) => ops.push(...o), () => []);
  return { ws, ops };
}

function replay(ops: Op[]) {
  const s = new Store();
  s.applyOps(ops, 'remote');
  return s.allStates().sort((a, b) => (a.k + a.id).localeCompare(b.k + b.id));
}

describe('coalesceOps', () => {
  it('turns a line typed key by key into one write of the line and one touch of its page', () => {
    const { ws, ops } = recording();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Hello' });
    const b = ws.createBlock({ pageId: p.id }, { text: '' });
    const before = ops.length;
    const line = 'call the venue about Friday';
    for (let i = 1; i <= line.length; i++) ws.updateBlock(b.id, { text: line.slice(0, i) });
    const typed = ops.slice(before);
    expect(typed.length).toBe(line.length * 2);
    const out = coalesceOps(typed);
    expect(out.map((o) => o.k).sort()).toEqual(['block', 'page']);
    expect(out.find((o) => o.k === 'block')!.f.text).toBe(line);
    expect(replay([...ops.slice(0, before), ...out])).toEqual(replay(ops));
  });

  it('keeps the fields of an earlier write that nothing later sets', () => {
    const { ws, ops } = recording();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Hello' });
    const b = ws.createBlock({ pageId: p.id }, { text: 'a' });
    ws.updateBlock(b.id, { type: 'task' });
    ws.updateBlock(b.id, { text: 'ab' });
    ws.updateBlock(b.id, { text: 'abc' });
    const out = coalesceOps(ops);
    // the block's creation still carries where it lives; its first text is overwritten
    const create = out.find((o) => o.k === 'block' && 'pageId' in o.f)!;
    expect(create.f.pageId).toBe(p.id);
    expect('text' in create.f).toBe(false);
    expect(out.some((o) => o.k === 'block' && o.f.type === 'task' && o.f.status === 'todo')).toBe(true);
    expect(out.length).toBeLessThan(ops.length);
    expect(replay(out)).toEqual(replay(ops));
  });

  it('gives the same state as every op, whatever was interleaved', () => {
    const { ws, ops } = recording();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Hello' });
    const q = ws.createPage({ collectionId: c.id, title: 'Other' });
    const a = ws.createBlock({ pageId: p.id }, { text: '' });
    const b = ws.createBlock({ pageId: p.id }, { text: '' });
    for (let i = 0; i < 40; i++) {
      ws.updateBlock(i % 3 ? a.id : b.id, { text: 'x'.repeat(i) });
      if (i % 7 === 0) ws.indent(b.id);
      if (i % 11 === 0) ws.outdent(b.id);
      if (i === 20) ws.moveBlock(a.id, { pageId: q.id });
      if (i === 25) ws.setTaskStatus(a.id, 'done');
    }
    ws.deleteBlock(b.id);
    const out = coalesceOps(ops);
    expect(out.length).toBeLessThan(ops.length / 4);
    expect(replay(out)).toEqual(replay(ops));
    // order among the survivors is kept
    const at = (o: Op) => ops.findIndex((x) => x.t === o.t && x.k === o.k && x.id === o.id);
    expect(out.map(at)).toEqual(out.map(at).sort((x, y) => x - y));
  });

  it('keeps writes by different actors apart, so each stays attributed', () => {
    const ops: Op[] = [
      { k: 'block', id: 'b', f: { text: 'mine' }, t: '1', a: 'u1' },
      { k: 'block', id: 'b', f: { text: 'agent' }, t: '2', a: 'agent:helper' },
      { k: 'block', id: 'b', f: { text: 'mine again' }, t: '3', a: 'u1' },
      { k: 'block', id: 'b', f: { text: 'mine, last' }, t: '4', a: 'u1' },
    ];
    expect(coalesceOps(ops).map((o) => o.f.text)).toEqual(['agent', 'mine, last']);
  });
});
