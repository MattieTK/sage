import { describe, expect, it } from 'vitest';
import {
  computeRewindPatches,
  computeUndoRewindPatches,
  previewRewind,
  type RewindOp,
  type RewindRecord,
} from '../shared/rewind';
import { diagPage } from '../worker/diag';

describe('Workspace Rewind', () => {
  const ops: RewindOp[] = [
    { n: 1, kind: 'page', id: 'p1', fields: { title: 'Original', icon: 'ti-book' }, actor: 'u1', at: 1000 },
    { n: 2, kind: 'block', id: 'b1', fields: { pageId: 'p1', text: 'First line', deleted: null }, actor: 'u1', at: 1000 },
    // Everything at >= 5000 is inside the rewind window
    { n: 3, kind: 'page', id: 'p1', fields: { title: 'Bad edit', banner: '/files/x' }, actor: 'agent:bot', at: 5000 },
    { n: 4, kind: 'block', id: 'b1', fields: { text: 'Corrupted' }, actor: 'agent:bot', at: 5100 },
    { n: 5, kind: 'block', id: 'b2', fields: { pageId: 'p1', text: 'Spam line', deleted: null }, actor: 'agent:bot', at: 5200 },
  ];

  it('previews ops, entities, pages, blocks and actors in the rewind window', () => {
    const p = previewRewind(ops, 5000);
    expect(p.ops).toBe(3);
    expect(p.entities).toBe(3);
    expect(p.pages).toBe(1);
    expect(p.blocks).toBe(2);
    expect(p.actors).toEqual(['agent:bot']);
  });

  it('computes exact rollback patches (restoring old values, nulling added fields, deleting created entities)', () => {
    const patches = computeRewindPatches(ops, 5000);
    const byKey = new Map(patches.map((p) => [`${p.kind}:${p.id}`, p]));

    expect(byKey.get('page:p1')?.patch).toEqual({ title: 'Original', banner: null });
    expect(byKey.get('page:p1')?.before).toEqual({ title: 'Bad edit', banner: '/files/x' });

    expect(byKey.get('block:b1')?.patch).toEqual({ text: 'First line' });
    expect(byKey.get('block:b1')?.before).toEqual({ text: 'Corrupted' });

    expect(byKey.get('block:b2')?.patch).toEqual({ deleted: true });
    expect(byKey.get('block:b2')?.before).toMatchObject({ text: 'Spam line', deleted: null });
  });

  it('supports Undo Last Rewind in both merge and discard modes', () => {
    const patches = computeRewindPatches(ops, 5000);
    const record: RewindRecord = {
      id: 'rw1',
      at: 6000,
      targetAt: 5000,
      minutes: 15,
      by: 'u1',
      afterN: 8,
      entities: patches.map((p) => ({ kind: p.kind, id: p.id, before: p.before })),
    };
    const opsAfter: RewindOp[] = [
      // User edited p1.title after the rewind, and created a brand-new block b3
      { n: 9, kind: 'page', id: 'p1', fields: { title: 'Post-rewind title' }, actor: 'u1', at: 7000 },
      { n: 10, kind: 'block', id: 'b3', fields: { pageId: 'p1', text: 'Kept on merge' }, actor: 'u1', at: 7100 },
    ];

    // Merge keeps post-rewind title edit and b3, while restoring banner, b1, b2
    const merged = computeUndoRewindPatches(record, opsAfter, ops, 'merge');
    const mMap = new Map(merged.map((p) => [`${p.kind}:${p.id}`, p.patch]));
    expect(mMap.get('page:p1')).toEqual({ banner: '/files/x' });
    expect(mMap.get('block:b1')).toEqual({ text: 'Corrupted' });
    expect(mMap.get('block:b2')).toMatchObject({ text: 'Spam line', deleted: null });
    expect(mMap.has('block:b3')).toBe(false);

    // Discard overwrites p1.title back to pre-rewind and deletes b3
    const discarded = computeUndoRewindPatches(record, opsAfter, ops, 'discard');
    const dMap = new Map(discarded.map((p) => [`${p.kind}:${p.id}`, p.patch]));
    expect(dMap.get('page:p1')).toEqual({ title: 'Bad edit', banner: '/files/x' });
    expect(dMap.get('block:b3')).toEqual({ deleted: true });
  });

  it('serves a self-contained diagnostics page HTML with Safe Mode, SW, IDB and Rewind controls', () => {
    const html = diagPage();
    expect(html).toContain('Sage Diagnostics');
    expect(html).toContain('/?safe_mode=yes');
    expect(html).toContain('Delete Service Worker');
    expect(html).toContain('Delete Local IndexedDB Data');
    expect(html).toContain('/rewind/undo');
  });
});
