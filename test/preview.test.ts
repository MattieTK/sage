import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { parsePreviewKey, previewFields, previewLines } from '../shared/preview';

function mk() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => []);
  ws.createCollection({ name: 'Notes' });
  return { store, ws };
}

describe('parsePreviewKey', () => {
  it('reads what a link points to', () => {
    expect(parsePreviewKey('page:abc')).toEqual({ kind: 'page', v: 'abc' });
    expect(parsePreviewKey('date:2026-11-10')).toEqual({ kind: 'date', v: '2026-11-10' });
    expect(parsePreviewKey('ref:b1')).toEqual({ kind: 'ref', v: 'b1' });
    expect(parsePreviewKey('tag:customer/halcyon')).toEqual({ kind: 'tag', v: 'customer/halcyon' });
  });
  it('keeps a title whole, colons included', () => {
    expect(parsePreviewKey('title:Q4: pricing')).toEqual({ kind: 'title', v: 'Q4: pricing' });
  });
  it('reads nothing from what is not a link', () => {
    expect(parsePreviewKey(undefined)).toBeNull();
    expect(parsePreviewKey('')).toBeNull();
    expect(parsePreviewKey('page:')).toBeNull();
    expect(parsePreviewKey('nope')).toBeNull();
    expect(parsePreviewKey('other:x')).toBeNull();
  });
});

describe('previewLines', () => {
  const label = (b: { text: string }) => (b.text.startsWith('{{') ? null : b.text);

  it('takes the first lines depth first, in outline order, leaving out empty ones and widgets', () => {
    const { store, ws } = mk();
    const p = ws.createPage({ title: 'Launch' });
    const brief = ws.createBlock({ pageId: p.id }, { text: 'Brief', type: 'heading', level: 2 });
    ws.createBlock({ pageId: p.id, parentId: brief.id }, { text: 'Ship the site' });
    ws.createBlock({ pageId: p.id, parentId: brief.id }, { text: '' });
    ws.createBlock({ pageId: p.id }, { text: '{{query #launch}}' });
    ws.createBlock({ pageId: p.id }, { text: 'Steps' });
    ws.createBlock({ pageId: p.id }, { text: 'Not shown' });
    const lines = previewLines(store, p.id, null, 3, label);
    expect(lines.map((l) => [l.text, l.depth])).toEqual([
      ['Brief', 0],
      ['Ship the site', 1],
      ['Steps', 0],
    ]);
  });

  it('leaves out what a collapsed line hides, and starts under a line when asked', () => {
    const { store, ws } = mk();
    const p = ws.createPage({ title: 'Notes' });
    const a = ws.createBlock({ pageId: p.id }, { text: 'Folded', collapsed: true });
    ws.createBlock({ pageId: p.id, parentId: a.id }, { text: 'Hidden' });
    const b = ws.createBlock({ pageId: p.id }, { text: 'Open' });
    const c = ws.createBlock({ pageId: p.id, parentId: b.id }, { text: 'Child' });
    ws.createBlock({ pageId: p.id, parentId: c.id }, { text: 'Grandchild' });
    ws.createBlock({ pageId: p.id, parentId: c.id }, { text: 'Deep' });
    expect(previewLines(store, p.id, null, 10, label).map((l) => l.text)).toEqual(['Folded', 'Open', 'Child', 'Grandchild', 'Deep']);
    expect(previewLines(store, p.id, b.id, 10, label).map((l) => [l.text, l.depth])).toEqual([
      ['Child', 0],
      ['Grandchild', 1],
      ['Deep', 1],
    ]);
  });

  it('stops reading as soon as it has enough lines', () => {
    const { store, ws } = mk();
    const p = ws.createPage({ title: 'Big' });
    for (let i = 0; i < 200; i++) ws.createBlock({ pageId: p.id }, { text: 'Line ' + i });
    let read = 0;
    const lines = previewLines(store, p.id, null, 4, (b) => (read++, b.text));
    expect(lines.map((l) => l.text)).toEqual(['Line 0', 'Line 1', 'Line 2', 'Line 3']);
    expect(read).toBe(4);
  });
});

describe('previewFields', () => {
  it('shows the properties cards show first, then the rest with a value, at most as many as asked', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({
      name: 'Tickets',
      fields: [
        { id: 'customer', label: 'Customer', type: 'text' },
        { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'blocked', label: 'Blocked' }] },
        { id: 'priority', label: 'Priority', type: 'choice', choices: [{ id: 'p0', label: 'P0' }] },
        { id: 'due', label: 'Due', type: 'datetime' },
        { id: 'escalated', label: 'Escalated', type: 'checkbox' },
        { id: 'score', label: 'Score', type: 'formula', formula: '1' },
        { id: 'note', label: 'Note', type: 'text' },
      ],
      views: [{ id: 'b', label: 'Board', type: 'board', groupFieldId: 'status', fieldIds: ['priority'] }],
    });
    const p = ws.createPage({ collectionId: c.id, title: 'TK-1', props: { Customer: 'Halcyon', Status: 'Blocked', Priority: 'P0', Escalated: true, Note: 'Call back' } });
    const col = store.collection(c.id);
    // the board's grouping and card properties, then the others in order; no tick, no formula nobody chose, nothing empty
    expect(previewFields(p, col, 5).map((f) => f.label)).toEqual(['Status', 'Priority', 'Customer', 'Note']);
    expect(previewFields(p, col, 2).map((f) => f.label)).toEqual(['Status', 'Priority']);
    expect(previewFields(p, undefined, 5)).toEqual([]);
  });
});
