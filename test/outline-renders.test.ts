// @vitest-environment happy-dom
// How many lines of a 500-line outline render when one thing changes. Each row counts once through
// rowTypeClass (called once per row render) and each line's text through InlineText.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Block, Member } from '../shared/types';
import type { Peer } from '../shared/protocol';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';

const counts = { rows: 0, texts: 0 };

vi.mock('../src/ui/outliner/tokens', async (load) => {
  const m = await load<typeof import('../src/ui/outliner/tokens')>();
  return { ...m, rowTypeClass: (b: Block) => (counts.rows++, m.rowTypeClass(b)) };
});
vi.mock('../src/ui/outliner/Inline', async (load) => {
  const m = await load<typeof import('../src/ui/outliner/Inline')>();
  return { ...m, InlineText: ({ text }: { text: string }) => (counts.texts++, text) };
});
// the line being edited shows a Lexical editor; what's counted here is which rows render, not the editor
vi.mock('../src/ui/outliner/BlockEditor', () => ({ BlockEditor: () => null }));

const { app } = await import('../src/client/app');
const { Outliner } = await import('../src/ui/outliner/Outliner');

const members: Member[] = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' }];
const KEY = 'panel:page';
const N = 500;
let ids: string[] = [];
let pageId = '';
let otherLine = '';
let root: Root;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const reset = () => {
  counts.rows = 0;
  counts.texts = 0;
};
const peer = (sid: string, blockId: string): Peer => ({ sid, userId: 'u-' + sid, name: 'Grace ' + sid, color: '#c33', pageId, blockId, at: Date.now() });

beforeAll(async () => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('t1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  const ws = app.ws;
  const c = ws.createCollection({ name: 'Notes' });
  const page = ws.createPage({ collectionId: c.id, title: 'Long' });
  pageId = page.id;
  ws.transact(() => {
    // 50 headings of 9 lines each; every third line is nested under the one before it
    for (let i = 0; i < N / 10; i++) {
      const h = ws.createBlock({ pageId }, { type: 'heading', level: 2, text: `Part ${i}` });
      let top: Block | null = null;
      for (let j = 0; j < 9; j++) {
        const b = ws.createBlock({ pageId, parentId: j % 3 === 2 ? top!.id : h.id }, { text: `Line ${i}.${j}` });
        if (j % 3 !== 2) top = b;
      }
    }
  });
  ids = app.store.flatten(pageId).map((r) => r.block.id);
  const other = ws.createPage({ collectionId: c.id, title: 'Other' });
  otherLine = ws.createBlock({ pageId: other.id }, { text: 'elsewhere' }).id;
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: KEY, hang: true })));
});

beforeEach(reset);

describe('rendering a 500-line outline', () => {
  it('mounts every line once', () => {
    expect(ids.length).toBe(N);
    expect(document.querySelectorAll('.row[data-key]').length).toBe(N);
    // the outline listens to the store, not each line
    expect((app.store as unknown as { listeners: Set<unknown> }).listeners.size).toBeLessThan(5);
  });

  it('renders one line when one line changes', async () => {
    await act(async () => void app.ws.updateBlock(ids[250], { text: 'Changed' }));
    expect(document.querySelector(`.row[data-id="${ids[250]}"]`)?.textContent).toContain('Changed');
    expect(counts).toEqual({ rows: 1, texts: 1 });
  });

  it('renders nothing for a change on another page', async () => {
    await act(async () => void app.ws.updateBlock(otherLine, { text: 'still elsewhere' }));
    expect(counts).toEqual({ rows: 0, texts: 0 });
  });

  it('renders only the lines whose editing state changes', async () => {
    await act(async () => app.edit(KEY, ids[10], 0));
    expect(counts.rows).toBe(1);
    reset();
    // the caret moving within the line, then to the next line
    await act(async () => app.edit(KEY, ids[10], 3));
    expect(counts.rows).toBe(1);
    reset();
    await act(async () => app.edit(KEY, ids[11], 0));
    expect(counts.rows).toBe(2);
    reset();
    await act(async () => app.ui.update({ editing: null }));
    expect(counts.rows).toBe(1);
  });

  it('renders only the lines whose selection changes', async () => {
    await act(async () => app.select(KEY, ids.slice(20, 23)));
    expect(counts.rows).toBe(3);
    reset();
    await act(async () => app.select(KEY, ids.slice(20, 24)));
    expect(counts.rows).toBe(1);
    reset();
    await act(async () => app.select(KEY, ids));
    expect(counts.rows).toBe(N - 4);
    expect(document.querySelectorAll('.row.selected').length).toBe(N);
    reset();
    // UI changes that aren't this outline's: a toast, another outline's selection
    await act(async () => app.ui.update({ toasts: [] }));
    expect(counts.rows).toBe(0);
    await act(async () => app.select(KEY, []));
    expect(counts.rows).toBe(N);
    reset();
    await act(async () => app.select('other:outline', [ids[0]]));
    expect(counts.rows).toBe(0);
  });

  it('renders only the lines a collaborator’s cursor moves between', async () => {
    await act(async () => app.sync.update({ peers: [peer('s1', ids[5])] }));
    expect(counts.rows).toBe(1);
    expect(document.querySelector(`.row[data-id="${ids[5]}"] .peer-tag`)?.textContent).toContain('Grace s1');
    reset();
    // presence messages arrive as new objects; the same cursors render nothing
    await act(async () => app.sync.update({ peers: [peer('s1', ids[5])] }));
    expect(counts.rows).toBe(0);
    await act(async () => app.sync.update({ peers: [peer('s1', ids[6])] }));
    expect(counts.rows).toBe(2);
  });

  it('renders the lines that appear and disappear when a heading folds', async () => {
    const heading = ids[0];
    const kids = app.store.flatten(pageId, heading).length;
    await act(async () => void app.ws.updateBlock(heading, { collapsed: true }));
    expect(document.querySelectorAll('.row[data-key]').length).toBe(N - kids);
    // only the folded line itself renders again; the rest of the page stays as it was
    expect(counts.rows).toBe(1);
    reset();
    await act(async () => void app.ws.updateBlock(heading, { collapsed: false }));
    expect(counts.rows).toBe(1 + kids);
  });
});
