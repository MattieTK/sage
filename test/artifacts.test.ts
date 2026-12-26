import { describe, expect, it } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { parseMarkdown, treeToMarkdown } from '../shared/markdown';
import { runQuery } from '../shared/query';
import { runTool } from '../shared/tools';
import { buildDeck, deckSummary } from '../shared/slides';
import { buildArtifactSrcDoc } from '../shared/rich';

function setup() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('test'), { id: 'u1', name: 'Ada' }, () => {});
  const c = ws.createCollection({ name: 'Notes' });
  const p = ws.createPage({ collectionId: c.id, title: 'Demo' });
  return { store, ws, c, p };
}

describe('HTML artifacts', () => {
  it('creates, updates, undoes and enforces size limits', () => {
    const { ws, store, p } = setup();
    const b = ws.createArtifact({ pageId: p.id }, { title: 'Counter', html: '<button>0</button>' });
    expect(b.type).toBe('artifact');
    expect(b.text).toBe('Counter');
    expect(b.html).toBe('<button>0</button>');

    ws.updateArtifact(b.id, { html: '<button>1</button>', title: 'Counter v2' });
    expect(store.block(b.id)?.text).toBe('Counter v2');
    expect(store.block(b.id)?.html).toBe('<button>1</button>');

    ws.undo();
    expect(store.block(b.id)?.text).toBe('Counter');
    expect(store.block(b.id)?.html).toBe('<button>0</button>');

    expect(() => ws.createArtifact({ pageId: p.id }, { title: 'Huge', html: 'x'.repeat(600_000) })).toThrow(/512 KiB/);
  });

  it('round-trips through markdown including block ids and nested backticks', () => {
    const { ws, p } = setup();
    const html = '<pre>```js\nconsole.log(1)\n```</pre>';
    const b = ws.createArtifact({ pageId: p.id }, { title: 'Snippet Widget', html });
    const md = treeToMarkdown(ws.tree(p.id), { ids: true });
    expect(md).toContain('````artifact Snippet Widget ^' + b.id);
    const parsed = parseMarkdown(md);
    expect(parsed.nodes).toHaveLength(1);
    expect(parsed.nodes[0].type).toBe('artifact');
    expect(parsed.nodes[0].id).toBe(b.id);
    expect(parsed.nodes[0].text).toBe('Snippet Widget');
    expect(parsed.nodes[0].html).toBe(html);

    // replaceContent updates the same block id in place
    const updatedMd = md.replace('console.log(1)', 'console.log(2)');
    ws.replaceContent(p.id, updatedMd);
    expect(ws.store.block(b.id)?.html).toContain('console.log(2)');
  });

  it('matches @artifact and @type=artifact in queries', () => {
    const { ws, store, p } = setup();
    ws.createBlock({ pageId: p.id }, { text: 'Plain line' });
    const art = ws.createArtifact({ pageId: p.id }, { title: 'ROI Calculator', html: '<div>calc</div>' });

    const r1 = runQuery('@artifact', { store, me: 'u1', members: [] });
    expect(r1.blocks.map((x) => x.id)).toEqual([art.id]);

    const r2 = runQuery('@type=artifact ROI', { store, me: 'u1', members: [] });
    expect(r2.blocks.map((x) => x.id)).toEqual([art.id]);
  });

  it('works via agent tools create_artifact and update_artifact', async () => {
    const { ws, store, p } = setup();
    const created = (await runTool(ws, 'create_artifact', { page: p.id, title: 'Chart', html: '<svg></svg>' })) as { id: string; type: string; htmlBytes: number };
    expect(created.type).toBe('artifact');
    expect(created.htmlBytes).toBe('<svg></svg>'.length);

    await runTool(ws, 'update_artifact', { block: created.id, html: '<svg><circle/></svg>' });
    expect(store.block(created.id)?.html).toBe('<svg><circle/></svg>');
    expect(store.block(created.id)?.text).toBe('Chart');
  });

  it('places artifacts cleanly on slides (full-slide alone, split beside text)', () => {
    const { ws, store, p } = setup();
    const h1 = ws.createBlock({ pageId: p.id }, { type: 'heading', level: 2, text: 'Solo Demo' });
    ws.createArtifact({ pageId: p.id, parentId: h1.id }, { title: 'Widget', html: '<div>hi</div>' });

    const h2 = ws.createBlock({ pageId: p.id }, { type: 'heading', level: 2, text: 'Split Demo' });
    ws.createBlock({ pageId: p.id, parentId: h2.id }, { text: 'Key takeaway' });
    ws.createArtifact({ pageId: p.id, parentId: h2.id }, { title: 'Calculator', html: '<div>calc</div>' });

    const deck = buildDeck(store, p.id);
    expect(deck?.slides[1].layout).toBe('image');
    expect(deck?.slides[1].images[0].type).toBe('artifact');
    expect(deck?.slides[2].layout).toBe('split');
    expect(deck?.slides[2].images[0].type).toBe('artifact');
    expect(deck?.slides[2].lines[0].text).toBe('Key takeaway');

    const summary = deckSummary(deck!);
    expect(summary.slides[1].images).toBe(1);
  });

  it('wraps HTML fragments and full documents safely for srcDoc', () => {
    const frag = buildArtifactSrcDoc('<h1>Hi</h1>', 'tok_1');
    expect(frag).toContain('<!doctype html>');
    expect(frag).toContain('<h1>Hi</h1>');
    expect(frag).toContain('tok_1');

    const full = buildArtifactSrcDoc('<html><head><title>T</title></head><body><p>Ok</p></body></html>', 'tok_2');
    expect(full).toContain('data-sage-theme');
    expect(full).toContain('tok_2');
    expect(full.indexOf('data-sage-theme')).toBeLessThan(full.indexOf('<title>'));
  });
});
