import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Block, Member } from '../shared/types';
import { applyImport, detectSource, planImport, type ExportEntry } from '../shared/import';
import { dateReader } from '../shared/import/common';
import { parseDocument } from '../shared/import/document';
import { importLogseq, parseLogseqPage, translateQuery } from '../shared/import/logseq';
import { importObsidian } from '../shared/import/obsidian';
import { logseqGraphEntries, logseqGraphFiles, UUIDS } from './fixtures/logseq-graph';
import { obsidianVaultEntries, obsidianVaultFiles } from './fixtures/obsidian-vault';
import { thymerExportEntries } from './fixtures/thymer-export';

const members: Member[] = [{ id: 'u1', name: 'Ada P.', handle: 'ada', role: 'owner' }];

function mk() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada P.' }, () => {}, () => members);
  const page = (title: string) => store.pageByTitle(title)!;
  const tree = (pageId: string, parent: string | null = null): Block[] => store.childrenOf(pageId, parent);
  const texts = (pageId: string, parent: string | null = null) => tree(pageId, parent).map((b) => b.text);
  const find = (pageId: string, text: string | RegExp) => flat(tree, pageId).find((b) => (typeof text === 'string' ? b.text === text : text.test(b.text)))!;
  return { store, ws, page, tree, texts, find };
}

const uploadFile = async (f: { name: string }) => `/files/ws/${f.name}`;

function flat(tree: (pageId: string, parent?: string | null) => Block[], pageId: string, parent: string | null = null): Block[] {
  return tree(pageId, parent).flatMap((b) => [b, ...flat(tree, pageId, b.id)]);
}

const local = (y: number, m: number, d: number, h: number, mi: number) => new Date(y, m - 1, d, h, mi).getTime();

describe('detecting the source', () => {
  it('knows each app by the files only it writes', () => {
    expect(detectSource(thymerExportEntries())).toBe('thymer');
    expect(detectSource(logseqGraphEntries())).toBe('logseq');
    expect(detectSource(obsidianVaultEntries())).toBe('obsidian');
    expect(detectSource([{ path: 'g/pages/a.md' }, { path: 'g/journals/2026_10_29.md' }])).toBe('logseq');
    expect(detectSource([{ path: 'notes/a.md' }])).toBeNull();
  });

  it('imports a Logseq graph chosen under Obsidian as Logseq', async () => {
    const { ws } = mk();
    expect((await planImport(ws, logseqGraphEntries(), 'obsidian')).source).toBe('logseq');
    // a plain folder of Markdown is read as the app that was chosen
    expect((await planImport(ws, [{ path: 'notes/a.md', data: '# A\n\ntext' }], 'obsidian')).source).toBe('obsidian');
  });
});

describe('Logseq: reading', () => {
  it('splits bullets, continuation lines and page properties', () => {
    const p = parseLogseqPage('title:: Hello\ntags:: a, b\n\n- one\n  more of one\n\t- child\n- ```\n  - not a bullet\n  ```\n');
    expect(p.props).toEqual([['title', 'Hello'], ['tags', 'a, b']]);
    expect(p.blocks).toHaveLength(2);
    const [one, code] = p.blocks as { lines: string[]; children: { lines: string[] }[] }[];
    expect(one.lines).toEqual(['one', 'more of one']);
    expect(one.children[0].lines).toEqual(['child']);
    expect(code.lines).toEqual(['```', '- not a bullet', '```']);
  });

  it('reads properties before a block’s text, and drops empty bullets', async () => {
    const { ws, page, tree } = mk();
    const id = '63b70dc8-1d59-4348-9737-e62b17fdabca';
    await importLogseq(ws, [
      { path: 'g/pages/A.md', data: `- id:: ${id}\n  Blocks in the last week\n- See ((${id}))\n-\n` },
    ]);
    const bs = tree(page('A').id);
    expect(bs.map((b) => [b.id, b.text])).toEqual([
      ['lsqb_' + id, 'Blocks in the last week'],
      [bs[1].id, `See ((lsqb_${id}))`],
    ]);
  });

  it('keeps text properties plain, and reads older Logseq’s marker times', async () => {
    const { ws, store, page, tree } = mk();
    await importLogseq(ws, [
      { path: 'g/pages/A.md', data: 'platforms:: [[All Platforms]] except [[Web]]\n\n- DONE ship it\n  todo:: 1621908700000\n  done:: 1621908710666\n' },
      { path: 'g/pages/B.md', data: 'platforms:: [[Desktop]]\n\n- b\n' },
    ]);
    const a = page('A');
    const f = store.collections.get(a.collectionId)!.fields.find((x) => x.label === 'Platforms')!;
    expect(f.type).toBe('text');
    expect(a.props[f.id]).toBe('All Platforms except Web');
    expect(tree(a.id)[0]).toMatchObject({ text: 'ship it', status: 'done', closedAt: 1621908710666 });
  });

  it('reads a first block of only properties as the page’s', () => {
    expect(parseLogseqPage('- type:: book\n  author:: Ada\n- text\n')).toMatchObject({ props: [['type', 'book'], ['author', 'Ada']], blocks: [{ lines: ['text'] }] });
  });

  it('reads dates in Logseq’s and Obsidian’s formats', () => {
    expect(dateReader('MMM do, yyyy', 'date-fns')('Oct 29th, 2026')).toBe('2026-10-29');
    expect(dateReader('yyyy_MM_dd', 'date-fns')('2026_10_29')).toBe('2026-10-29');
    expect(dateReader('EEEE, dd.MM.yyyy', 'date-fns')('Thursday, 29.10.2026')).toBe('2026-10-29');
    expect(dateReader('YYYY-MM-DD', 'moment')('2026-10-29')).toBe('2026-10-29');
    expect(dateReader('dddd, MMMM Do YYYY', 'moment')('Thursday, October 29th 2026')).toBe('2026-10-29');
    expect(dateReader('[Day] YYYY.MM.DD', 'moment')('Day 2026.10.29')).toBe('2026-10-29');
    expect(dateReader('YYYY-MM-DD', 'moment')('Website')).toBeNull();
  });

  it('translates the simple queries Sage can run', () => {
    const ref = (t: string) => `@linkto=${JSON.stringify(t)}`;
    expect(translateQuery('(task TODO DOING)', ref)).toBe('@todo or @inprogress');
    expect(translateQuery('(and [[Website]] (task NOW))', ref)).toBe('@linkto="Website" and @inprogress');
    expect(translateQuery('(or #urgent "launch")', ref)).toBe('#urgent or "launch"');
    expect(translateQuery('(and (todo later) (not [[Done]]))', ref)).toBe('@todo and not @linkto="Done"');
    expect(translateQuery('(priority a)', ref)).toBe('@important');
    expect(translateQuery('(between -7d today)', ref)).toBeNull();
    expect(translateQuery('(page "x")', ref)).toBeNull();
  });
});

describe('Logseq: importing a graph', () => {
  it('makes one collection with properties inferred from the pages', async () => {
    const { store, ws, page } = mk();
    await importLogseq(ws, logseqGraphEntries(), { uploadFile });
    const site = page('Website');
    const c = store.collections.get(site.collectionId)!;
    expect(c.name).toBe('garden');
    expect(c.sidebar?.display).toBe('subpages');
    const f = Object.fromEntries(c.fields.map((x) => [x.label, x]));
    expect(f.Type).toMatchObject({ type: 'record' });
    expect(f.Budget.type).toBe('number');
    expect(f.Tags).toMatchObject({ type: 'tag', many: true });
    expect(site.props[f.Type.id]).toBe(page('Project').id);
    expect(site.props[f.Budget.id]).toBe(12000);
    expect(site.props[f.Tags.id]).toEqual(['work', 'launch']);
    expect(site.props[f.Status.id]).toBe('active');
    // title:: and alias:: are Logseq's, not properties
    expect(c.fields.some((x) => /alias|title/i.test(x.label))).toBe(false);
  });

  it('keeps the outline, with markers, priorities, dates and logged time', async () => {
    const { ws, page, texts, find, tree } = mk();
    await importLogseq(ws, logseqGraphEntries(), { uploadFile });
    const site = page('Website');
    const tasks = find(site.id, 'Tasks');
    expect(tasks).toMatchObject({ type: 'heading', level: 2 });
    const byText = Object.fromEntries(tree(site.id, tasks.id).map((b) => [b.text, b]));
    expect(byText['Book the venue @2026-11-02']).toMatchObject({ type: 'task', status: 'important', id: 'lsqb_' + UUIDS.venue });
    expect(byText['Write the copy']).toMatchObject({ status: 'inprogress', timeLog: [[local(2026, 10, 27, 9, 0), local(2026, 10, 27, 10, 30)], [local(2026, 10, 28, 14, 0), null]] });
    expect(byText['Pick a palette']).toMatchObject({ status: 'done', closedAt: local(2026, 10, 26, 11, 45) });
    expect(byText['Send the brief'].status).toBe('todo');
    expect(byText['Send the brief'].scheduled).toEqual([ws.store.journalPage('2026-10-30', 'u1')!.id]);
    expect(byText['Review mockups'].status).toBe('inprogress');
    expect(byText['Sign-off from legal'].status).toBe('waiting');
    expect(byText['Print flyers'].status).toBe('canceled');
    // journal links are dates; block properties stay readable
    expect(texts(site.id)[0]).toBe("The relaunch of [[Acme]]'s site, due @2026-11-14\nowner:: [[Ada]]");
    expect(find(site.id, 'Notes').collapsed).toBe(true);
    expect(find(site.id, /not a bullet/)).toMatchObject({ type: 'code', lang: 'js' });
    expect(find(site.id, 'Good design is as little design as possible.')).toMatchObject({ type: 'quote', id: 'lsqb_' + UUIDS.quote });
  });

  it('converts links, references, embeds, queries and attachments', async () => {
    const { ws, page, texts, find } = mk();
    await importLogseq(ws, logseqGraphEntries(), { uploadFile });
    const site = page('Website');
    expect(texts(site.id)).toContain('Brief: [brief.pdf](/files/ws/brief.pdf) and ==key== points');
    // [[page]] in a Logseq query also matches the page's own blocks, as @backref does
    expect(texts(site.id)).toContain(`{{query (@todo or @inprogress) and @backref=${site.id}}}`);
    expect(texts(site.id)).toContain('`{{query (between -7d today)}}`');
    expect(texts(site.id)).toContain('{{youtube https://youtu.be/abc123}}');
    // Logseq has no mentions: @ada stays text; tags Sage can't spell plainly are bracketed
    expect(texts(site.id)).toContain('Email ada@example.com or \\@ada, #[[big ideas]] and #[[c++]]');
    const copy = page('Website/Copy');
    expect(copy.parentId).toBe(site.id);
    expect(texts(copy.id, find(copy.id, 'Draft headline').id)).toEqual([`Refers to ((lsqb_${UUIDS.venue}))`, `{{embed ((lsqb_${UUIDS.quote}))}}`]);
    // aliases: links that use one reach the page, labelled as written
    expect(texts(page('Ada').id)).toEqual(['Works on [[Website|Site]] and [[Website|Homepage]]']);
  });

  it('turns images into image blocks and uploads them', async () => {
    const { ws, page, tree } = mk();
    const r = await importLogseq(ws, logseqGraphEntries(), { uploadFile });
    const img = tree(page('Website').id).find((b) => b.type === 'image')!;
    expect(img.url).toBe('/files/ws/diagram_1698.png');
    // alt text that only repeats the file name isn't kept as a caption
    expect(img.text).toBe('');
    expect(r.files.uploaded).toBe(2);
  });

  it('writes journals to journal days, and reads unbulleted pages', async () => {
    const { ws, store, page, texts } = mk();
    await importLogseq(ws, logseqGraphEntries(), { uploadFile });
    const day = store.journalPage('2026-10-28', 'u1')!;
    expect(texts(day.id)).toEqual(['Met with [[Ada]] about the [[Website]]', 'Follow up on @2026-10-27']);
    expect(texts(store.journalPage('2026-10-29', 'u1')!.id)).toEqual(['Today #launch']);
    // the file's own # title isn't repeated under the page title
    expect(texts(page('Notes about this graph').id)).toEqual(['Written outside Logseq, without bullets.', 'a plain list item', 'another']);
  });

  it('reports what it left out', async () => {
    const { ws } = mk();
    const r = await importLogseq(ws, logseqGraphEntries());
    const codes = new Set(r.issues.map((i) => i.code));
    for (const c of ['org-mode', 'not-imported', 'app-css', 'alias', 'priority', 'query', 'query-translated', 'block-props']) expect(codes).toContain(c);
    // backups and the Org page aren't pages
    expect(r.summary).toMatchObject({ collections: 2, pages: 5, journalPages: 2, files: 2 });
  });

  it('re-imports without duplicating, and keeps what was added in Sage', async () => {
    const { ws, store, page, texts } = mk();
    await importLogseq(ws, logseqGraphEntries(), { uploadFile });
    const n = store.livePages().length;
    const site = page('Website');
    ws.insertMarkdown(site.id, '- written in Sage');
    const again = await importLogseq(ws, logseqGraphEntries(), { uploadFile });
    expect(again.pages.created).toBe(0);
    expect(again.blocks).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(again.files.reused).toBe(2);
    expect(store.livePages()).toHaveLength(n);
    // a line written between imported ones stays between them when the source gains, loses and moves others
    const graph = (lines: string[]) => Object.entries({ ...logseqGraphFiles(), 'garden/pages/Ada.md': lines.map((l) => `- ${l}\n`).join('') }).map(([path, data]) => ({ path, data }));
    await importLogseq(ws, graph(['a', 'b', 'c', 'd', 'e']), { uploadFile });
    const ada = page('Ada').id;
    ws.insertNodes(ada, [{ type: 'text', text: 'mine', children: [] }], { after: store.childrenOf(ada, null).find((b) => b.text === 'b')!.id });
    await importLogseq(ws, graph(['a', 'b', 'c', 'd', 'e', 'f']), { uploadFile });
    expect(texts(ada)).toEqual(['a', 'b', 'mine', 'c', 'd', 'e', 'f']);
    // a block gone from the graph goes; Sage's own line stays
    const files = logseqGraphFiles();
    files['garden/pages/Ada.md'] = 'role:: Designer\n\n- Rewritten\n';
    const third = await importLogseq(ws, Object.entries(files).map(([path, data]) => ({ path, data })), { uploadFile });
    expect(texts(page('Ada').id)).toEqual(['Rewritten', 'mine']);
    expect(third.blocks.updated).toBe(1);
    expect(texts(site.id)).toContain('written in Sage');
  });
});

describe('Obsidian: reading', () => {
  it('outlines a document: headings own their sections, lists nest, paragraphs keep their lines', () => {
    const src = '# A\n\nIntro\nsecond line\n\n## B\n- one\n    - two\n\n  more of one\n- three\n\n# C\ntext ^anchor\n';
    const nodes = parseDocument(src.split('\n'), 0, { obsidian: true });
    expect(nodes.map((n) => n.text)).toEqual(['A', 'C']);
    const [a, c] = nodes;
    expect(a.children.map((n) => n.text)).toEqual(['Intro\nsecond line', 'B']);
    const b = a.children[1];
    expect(b.children.map((n) => n.text)).toEqual(['one', 'three']);
    expect(b.children[0].children.map((n) => n.text)).toEqual(['two', 'more of one']);
    expect(c.children[0]).toMatchObject({ text: 'text', anchor: 'anchor' });
    expect(parseDocument(['- [ ] a task ^t1'], 0, { obsidian: true })[0]).toMatchObject({ kind: 'task', text: 'a task', anchor: 't1' });
  });

  it('reads callouts, quotes, fences, maths, tables and setext headings', () => {
    const src = 'Title\n=====\n\n> [!warning] Careful\n> body\n\n> plain\n> quote\n\n$$\nx^2\n$$\n\n| a | b |\n|---|---|\n\n```py\nprint(1)\n```\n';
    const kinds = parseDocument(src.split('\n')).map((n) => [n.kind, n.text]);
    expect(kinds).toEqual([['heading', 'Title']]);
    const under = parseDocument(src.split('\n'))[0].children.map((n) => [n.kind, n.text, n.lang]);
    expect(under).toEqual([
      ['callout', 'Careful', 'warning'],
      ['quote', 'plain\nquote', undefined],
      ['math', 'x^2', 'latex'],
      ['table', '| a | b |\n|---|---|', undefined],
      ['code', 'print(1)', 'py'],
    ]);
  });
});

describe('Obsidian: importing a vault', () => {
  it('makes a collection per top-level folder, and pages for the folders below', async () => {
    const { ws, store, page } = mk();
    await importObsidian(ws, obsidianVaultEntries(), { uploadFile });
    // in sidebar order, whatever order the files came in: the vault's own notes, then folders by name
    const names = store.liveCollections().filter((c) => c.kind !== 'journal').sort((a, b) => (a.order < b.order ? -1 : 1)).map((c) => c.name);
    expect(names).toEqual(['Atlas', 'Daily', 'People', 'Projects']);
    const { store: s2, ws: w2 } = mk();
    await importObsidian(w2, [...obsidianVaultEntries()].reverse(), { uploadFile });
    expect(s2.liveCollections().filter((c) => c.kind !== 'journal').sort((a, b) => (a.order < b.order ? -1 : 1)).map((c) => c.name)).toEqual(names);
    const clients = page('Clients');
    expect(clients.collectionId).toBe(page('Website').collectionId);
    // the folder note stands for the folder; a folder without one gets a page
    expect(page('Acme').parentId).toBe(clients.id);
    expect(page('Old site').parentId).toBe(page('Archive').id);
    expect(page('Archive').icon).toBe('ti-folder');
    expect(store.pageByTitle('Deleted')).toBeUndefined();
    expect(store.pageByTitle('Drawing')).toBeUndefined();
  });

  it('types frontmatter as properties', async () => {
    const { ws, store, page } = mk();
    await importObsidian(ws, obsidianVaultEntries(), { uploadFile });
    const site = page('Website');
    const f = Object.fromEntries(store.collections.get(site.collectionId)!.fields.map((x) => [x.label, x]));
    expect(Object.keys(f)).toEqual(['Status', 'Budget', 'Due', 'Done', 'Tags', 'Owner']);
    expect(site.props[f.Budget.id]).toBe(12000);
    expect(site.props[f.Due.id]).toBe('2026-11-14');
    expect(site.props[f.Done.id]).toBe(false);
    expect(site.props[f.Tags.id]).toEqual(['work', 'launch']);
    expect(site.props[f.Owner.id]).toBe(page('Ada').id);
  });

  it('outlines notes and converts their Markdown', async () => {
    const { ws, page, texts, find, tree } = mk();
    await importObsidian(ws, obsidianVaultEntries(), { uploadFile });
    const site = page('Website');
    expect(texts(site.id)).toEqual(['The relaunch of the site.', 'Tasks', 'Notes']);
    const tasks = tree(site.id, find(site.id, 'Tasks').id);
    expect(tasks.map((b) => [b.text, b.status])).toEqual([
      ['Book the venue @2026-11-02', 'todo'],
      ['Write the copy', 'inprogress'],
      ['Pick a palette', 'done'],
      ['Print flyers', 'canceled'],
      ['Parent task', 'todo'],
    ]);
    expect(texts(site.id, tasks[4].id)).toEqual(['Child task']);
    const notes = tree(site.id, find(site.id, 'Notes').id);
    expect(notes.map((b) => [b.type, b.text])).toEqual([
      ['callout', 'Budget'],
      ['callout', 'Ask for two quotes.'],
      ['quote', 'A plain quote\nover two lines.'],
      ['text', '| Item | Cost |\n| --- | --- |\n| Venue | 2000 |'],
      ['code', 'const x = 1;'],
      ['text', 'Paragraph line one\nline two, with ==highlight== and #tag/nested.'],
      ['numbered', 'first'],
      ['numbered', 'second'],
      ['image', ''],
      ['file', 'brief.pdf'],
      ['text', 'Inline [diagram.png](/files/ws/diagram.png) in text, and [a link](https://example.com).\nEmbedded: {{embed [[Ada]]}}'],
    ]);
    expect(notes[0].lang).toBe('warning');
    expect(notes[8].url).toBe('/files/ws/diagram.png');
  });

  it('resolves wikilinks, block ids, aliases and daily notes', async () => {
    const { ws, store, page, texts, find } = mk();
    await importObsidian(ws, obsidianVaultEntries(), { uploadFile });
    const goal = find(page('Website').id, 'The relaunch of the site.');
    expect(texts(page('Inbox').id)).toEqual([`Things to sort. See [[Website]] and [[Website|the tasks]].\nAlso [[Missing note]] and ((${goal.id})).`]);
    expect(texts(page('Ada').id)).toEqual(['Ada works on [[Website|Site]].']);
    expect(texts(page('Acme').id)).toEqual(['Acme Corp, a client. Mentioned on @2026-10-28.']);
    expect(texts(page('Old site').id)).toEqual(['The old site. [[Website]]']);
    const day = store.journalPage('2026-10-28', 'u1')!;
    expect(texts(day.id)).toEqual(['Met [[Ada]] about [[Website]]', 'Follow up']);
    // a note in the daily folder that isn't named like a day stays a page
    expect(page('Daily template ideas')).toBeTruthy();
  });

  it('re-imports idempotently', async () => {
    const { ws, store } = mk();
    await importObsidian(ws, obsidianVaultEntries(), { uploadFile });
    const n = store.livePages().length;
    const again = await importObsidian(ws, obsidianVaultEntries(), { uploadFile });
    expect(again.pages.created).toBe(0);
    expect(again.blocks).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(store.livePages()).toHaveLength(n);
  });

  it('gives imported pages titles nothing else has', async () => {
    const { ws, store } = mk();
    ws.createPage({ title: 'Website', collectionId: ws.createCollection({ name: 'Mine' }).id });
    const r = await importObsidian(ws, obsidianVaultEntries(), { uploadFile });
    expect(store.pageByTitle('Website (Projects)')).toBeTruthy();
    expect(r.issues.some((i) => i.code === 'title-renamed')).toBe(true);
    // links follow the rename
    expect(store.childrenOf(store.pageByTitle('Inbox')!.id, null)[0].text).toContain('[[Website (Projects)|Website]]');
  });

  it('plans the same from a ZIP as from the folder', async () => {
    const { ws } = mk();
    const fromFolder = await planImport(ws, obsidianVaultEntries(), 'obsidian');
    const zip = await makeZip(Object.entries(obsidianVaultFiles()).map(([path, data]) => ({ path, data })));
    const fromZip = await planImport(ws, zip, 'thymer');
    expect(fromZip.source).toBe('obsidian');
    expect(fromZip.summary).toEqual(fromFolder.summary);
    const r = await applyImport(ws, fromZip, { uploadFile });
    expect(r.pages.created).toBe(fromFolder.summary.pages + fromFolder.summary.journalPages);
  });
});

/** a stored (uncompressed) ZIP: enough to test reading one */
async function makeZip(entries: ExportEntry[]): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.path);
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(26, name.length, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(12, (10 << 11) | (30 << 5), true); // 10:30
    cd.setUint16(14, ((2026 - 1980) << 9) | (10 << 5) | 29, true); // 2026-10-29
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    for (const c of [new Uint8Array(local.buffer), name, data]) {
      chunks.push(c);
      offset += c.length;
    }
    central.push(new Uint8Array(cd.buffer), name);
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}
