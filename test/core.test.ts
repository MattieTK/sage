import { describe, it, expect, vi } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Op, Member } from '../shared/types';
import { parseMarkdown, treeToMarkdown, type TreeBlock } from '../shared/markdown';
import { parseInline, extractRefs, linkMarkdown } from '../shared/inline';
import { parseDate, iso, addDays, today } from '../shared/dates';
import { stableOrder } from '../src/ui/stableOrder';
import { formatDuration, taskTimeSummary } from '../shared/taskTime';

const members: Member[] = [
  { id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' },
  { id: 'u2', name: 'Grace Hopper', handle: 'grace', role: 'member' },
];

function mk(node = 'n1', sink: (ops: Op[]) => void = () => {}) {
  const store = new Store();
  const ws = new Workspace(store, new HLC(node), { id: 'u1', name: 'Ada' }, sink, () => members);
  return { store, ws };
}

describe('workspace + store', () => {
  it('creates pages and outlines and keeps order', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Hello' });
    const a = ws.createBlock({ pageId: p.id }, { text: 'a' });
    const b = ws.createBlock({ pageId: p.id }, { text: 'b' });
    const c2 = ws.createBlock({ pageId: p.id }, { text: 'c' });
    expect(store.childrenOf(p.id, null).map((x) => x.text)).toEqual(['a', 'b', 'c']);
    ws.indent(b.id);
    expect(store.childrenOf(p.id, a.id).map((x) => x.text)).toEqual(['b']);
    ws.indent(c2.id);
    expect(store.childrenOf(p.id, a.id).map((x) => x.text)).toEqual(['b', 'c']);
    ws.outdent(b.id);
    // c followed b so it becomes b's child
    expect(store.childrenOf(p.id, null).map((x) => x.text)).toEqual(['a', 'b']);
    expect(store.childrenOf(p.id, b.id).map((x) => x.text)).toEqual(['c']);
    ws.shift(b.id, -1);
    expect(store.childrenOf(p.id, null).map((x) => x.text)).toEqual(['b', 'a']);
  });

  it('converges two replicas regardless of op order (LWW per field)', () => {
    const opsA: Op[] = [];
    const opsB: Op[] = [];
    const A = mk('A', (o) => opsA.push(...o));
    const B = mk('B', (o) => opsB.push(...o));
    const c = A.ws.createCollection({ name: 'Notes', id: 'c1' });
    const p = A.ws.createPage({ collectionId: c.id, title: 'P', id: 'p1' });
    const blk = A.ws.createBlock({ pageId: p.id }, { text: 'x', id: 'b1' });
    B.store.applyOps(opsA, 'remote');
    opsA.length = 0;
    A.ws.updateBlock(blk.id, { text: 'from A' });
    B.ws.updateBlock(blk.id, { type: 'task' });
    B.ws.updateBlock(blk.id, { text: 'from B' });
    const a2 = [...opsA];
    const b2 = [...opsB];
    A.store.applyOps(b2, 'remote');
    B.store.applyOps([...a2].reverse(), 'remote');
    expect(A.store.block('b1')!.text).toBe(B.store.block('b1')!.text);
    expect(A.store.block('b1')!.type).toBe('task');
    expect(B.store.block('b1')!.type).toBe('task');
  });

  it('undo and redo', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Hello' });
    const a = ws.createBlock({ pageId: p.id }, { text: 'a' });
    ws.updateBlock(a.id, { text: 'changed' }, 'x1');
    expect(store.block(a.id)!.text).toBe('changed');
    ws.undo();
    expect(store.block(a.id)!.text).toBe('a');
    ws.redo();
    expect(store.block(a.id)!.text).toBe('changed');
  });

  it('undo and redo say which pages they changed', () => {
    const { ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const a = ws.createPage({ collectionId: c.id, title: 'A' });
    const b = ws.createPage({ collectionId: c.id, title: 'B' });
    const x = ws.createBlock({ pageId: a.id }, { text: 'one' });
    ws.updateBlock(x.id, { text: 'two' });
    ws.renamePage(b.id, 'Bee');
    ws.undo();
    expect(ws.replayedPages).toEqual([b.id]);
    ws.undo();
    expect(ws.replayedPages).toEqual([a.id]);
    ws.redo();
    expect(ws.replayedPages).toEqual([a.id]);
  });

  it('renaming a page rewrites links', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const target = ws.createPage({ collectionId: c.id, title: 'Alpha' });
    const p = ws.createPage({ collectionId: c.id, title: 'Other' });
    const b = ws.createBlock({ pageId: p.id }, { text: 'see [[Alpha]] and [[alpha|the a]]' });
    expect(ws.backlinks(target.id).map((x) => x.id)).toEqual([b.id]);
    ws.renamePage(target.id, 'Beta');
    expect(store.block(b.id)!.text).toBe('see [[Beta]] and [[Beta|the a]]');
    expect(ws.backlinks(target.id).map((x) => x.id)).toEqual([b.id]);
  });

  it('a journal day nobody has written in still has its backlinks', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Plans' });
    const due = ws.createBlock({ pageId: p.id }, { text: '[ ] call the venue @2026-11-03' });
    const linked = ws.createBlock({ pageId: p.id }, { text: 'see [[2026-11-03]]' });
    ws.createBlock({ pageId: p.id }, { text: 'nothing about that day' });
    const id = ws.journalPageId('2026-11-03');
    expect(store.page(id)).toBeUndefined();
    const day = { id, title: '2026-11-03', journalDate: '2026-11-03' };
    expect(new Set(ws.backlinksTo(day).map((b) => b.id))).toEqual(new Set([due.id, linked.id]));
    // the page it becomes when written in has the id the view used, and the same backlinks
    const page = ws.journal('2026-11-03');
    expect(page.id).toBe(id);
    expect(new Set(ws.backlinks(page.id).map((b) => b.id))).toEqual(new Set([due.id, linked.id]));
  });

  it('markdown round trip', () => {
    const { ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({
      collectionId: c.id,
      title: 'Doc',
      markdown: '# Intro\nSome text\n- one\n  - [ ] task under one\n  - [x] done\n- two\n## Sub\n```js\nconst x = 1;\n```\n',
    });
    const md = ws.pageMarkdown(p.id, { frontmatter: false });
    expect(md).toContain('- # Intro');
    expect(md).toContain('    - [ ] task under one');
    expect(md).toContain('```js');
    const tree = ws.tree(p.id);
    expect(tree[0].text).toBe('Intro');
    expect(tree[0].children.map((x) => x.text)).toEqual(['Some text', 'one', 'two', 'Sub']);
    // replaceContent with ids keeps identities
    const withIds = ws.pageMarkdown(p.id, { ids: true, frontmatter: false });
    const edited = withIds.replace('Some text', 'Edited text');
    const before = tree[0].children[0].id;
    ws.replaceContent(p.id, edited);
    const after = ws.tree(p.id)[0].children[0];
    expect(after.id).toBe(before);
    expect(after.text).toBe('Edited text');
  });

  it('journal pages are deterministic per date+user', () => {
    const { ws } = mk();
    const a = ws.journal('2026-10-27', 'u1');
    const b = ws.journal('2026-10-27', 'u1');
    expect(a.id).toBe(b.id);
  });

  it('adds choice options one after another without losing any', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Projects' });
    const f = ws.addField(c.id, { label: 'Tags', type: 'choice', many: true, choices: [{ id: 'red', label: 'Red' }] });
    const p = ws.createPage({ collectionId: c.id, title: 'P' });
    // the picker creates an option, picks it, then does it again, holding the field it opened with
    for (const label of ['Blue', 'Green']) {
      const ch = ws.addChoice(c.id, f.id, label);
      ws.setProp(p.id, f.id, [...((store.page(p.id)!.props[f.id] as string[]) ?? []), ch.id]);
    }
    const live = () => store.collection(c.id)!.fields.find((x) => x.id === f.id)!;
    expect(live().choices!.map((x) => x.label)).toEqual(['Red', 'Blue', 'Green']);
    expect(store.page(p.id)!.props[f.id]).toEqual(['blue', 'green']);
  });

  it('never gives a new choice option an id already taken', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Projects' });
    // an option renamed after it was created keeps its old id
    const f = ws.addField(c.id, { label: 'Status', type: 'choice', choices: [{ id: 'doing', label: 'Started' }] });
    const ch = ws.addChoice(c.id, f.id, 'Doing');
    expect(ch.id).not.toBe('doing');
    expect(store.collection(c.id)!.fields[0].choices!.map((x) => x.label)).toEqual(['Started', 'Doing']);
  });

  it('creates each new choice label once when setting several at a time', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Projects' });
    const f = ws.addField(c.id, { label: 'Tags', type: 'choice', many: true });
    const p = ws.createPage({ collectionId: c.id, title: 'P' });
    ws.setProp(p.id, 'Tags', ['Alpha', 'Beta', 'alpha']);
    expect(store.collection(c.id)!.fields[0].choices!.map((x) => x.label)).toEqual(['Alpha', 'Beta']);
    expect(new Set(store.page(p.id)!.props[f.id] as string[])).toEqual(new Set(['alpha', 'beta']));
  });
});

describe('query language', () => {
  const setup = () => {
    const { ws } = mk();
    const notes = ws.createCollection({ name: 'Notes' });
    const projects = ws.createCollection({
      name: 'Projects',
      fields: [
        { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'ip', label: 'In progress' }, { id: 'done', label: 'Done' }] },
        { id: 'owner', label: 'Owner', type: 'user' },
        { id: 'due', label: 'Due date', type: 'datetime' },
        { id: 'effort', label: 'Effort', type: 'number' },
      ],
    });
    const launch = ws.createPage({ collectionId: projects.id, title: 'Website launch', props: { Status: 'In progress', Owner: 'ada', 'Due date': '2020-01-01', Effort: 5 } });
    const other = ws.createPage({ collectionId: projects.id, title: 'Other', props: { Status: 'Done', Effort: 1 } });
    const n = ws.createPage({ collectionId: notes.id, title: 'Meeting' });
    const yest = iso(addDays(today(), -1));
    const t1 = ws.createBlock({ pageId: n.id }, { type: 'task', text: `Send invoice @${yest} #billing-q4 @ada` });
    const t2 = ws.createBlock({ pageId: n.id }, { type: 'task', status: 'done', text: 'Book venue [[Website launch]]' });
    const t3 = ws.createBlock({ pageId: n.id }, { type: 'task', status: 'important', text: 'Fix the budget' });
    const p1 = ws.createBlock({ pageId: launch.id }, { text: 'release notes for launch' });
    return { ws, launch, other, t1, t2, t3, p1 };
  };

  it('words, tasks and flags', () => {
    const { ws, t1, t2, t3 } = setup();
    expect(ws.query('@todo').blocks.map((b) => b.id).sort()).toEqual([t1.id, t3.id].sort());
    expect(ws.query('@done').blocks.map((b) => b.id)).toEqual([t2.id]);
    expect(ws.query('@important').blocks.map((b) => b.id)).toEqual([t3.id]);
    expect(ws.query('budget').blocks.map((b) => b.id)).toEqual([t3.id]);
    expect(ws.query('"release notes"').blocks.length).toBe(1);
    expect(ws.query('@todo and not @important').blocks.map((b) => b.id)).toEqual([t1.id]);
    expect(ws.query('invoice OR venue').blocks.length).toBe(2);
  });

  it('dates, people, tags, links', () => {
    const { ws, t1, t2 } = setup();
    expect(ws.query('@overdue').blocks.map((b) => b.id)).toEqual([t1.id]);
    expect(ws.query('@yesterday').blocks.map((b) => b.id)).toEqual([t1.id]);
    expect(ws.query('@due <= today').blocks.map((b) => b.id)).toEqual([t1.id]);
    expect(ws.query('@me').blocks.map((b) => b.id)).toEqual([t1.id]);
    expect(ws.query('@ada').blocks.map((b) => b.id)).toEqual([t1.id]);
    expect(ws.query('#billing-').blocks.map((b) => b.id)).toEqual([t1.id]);
    expect(ws.query('@linkto="Website launch"').blocks.map((b) => b.id)).toEqual([t2.id]);
    expect(ws.query('@unassigned @task').blocks.length).toBe(2);
  });

  it('collection properties and @page', () => {
    const { ws, launch, other, p1 } = setup();
    expect(ws.query('@Projects.Status="In progress" @page').pages.map((p) => p.id)).toEqual([launch.id]);
    expect(ws.query('@Projects.Owner=@me @page').pages.map((p) => p.id)).toEqual([launch.id]);
    expect(ws.query('@Projects.Effort > 2 @page').pages.map((p) => p.id)).toEqual([launch.id]);
    expect(ws.query('@Projects."Due date" < today @page').pages.map((p) => p.id)).toEqual([launch.id]);
    expect(ws.query('@Projects.Status!="In progress" @page').pages.map((p) => p.id)).toEqual([other.id]);
    expect(ws.query('@Projects.Status="In progress"').blocks.map((b) => b.id)).toEqual([p1.id]);
    expect(ws.query('@Projects.Status="Nope"').error).toMatch(/Status has no option "Nope"/);
    expect(ws.query('@Nope.Status="x"').error).toMatch(/No collection named "Nope"/);
    expect(ws.query('@blargh').error).toMatch(/Unknown filter @blargh/);
  });

  it('ranks every match before applying the limit', () => {
    const { ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(1000);
      const older = ws.createPage({ collectionId: c.id, title: 'Older' });
      ws.createBlock({ pageId: older.id }, { text: 'alpha one' });
      now.mockReturnValue(2000);
      const newer = ws.createPage({ collectionId: c.id, title: 'Newer' });
      const fresh = ws.createBlock({ pageId: newer.id }, { text: 'alpha two' });
      const r = ws.query('alpha', { limit: 1 });
      expect(r.total).toBe(2);
      expect(r.blocks.map((b) => b.id)).toEqual([fresh.id]);
    } finally {
      now.mockRestore();
    }
  });
});

describe('inline + markdown + dates', () => {
  it('parses inline syntax', () => {
    const r = extractRefs('Call @grace about [[Project X]] on @2026-11-02T15:00 #urgent ((abc123)) see https://x.com/a.');
    expect(r.pages).toEqual(['Project X']);
    expect(r.mentions).toEqual(['grace']);
    expect(r.dates).toEqual(['2026-11-02']);
    expect(r.times).toEqual(['15:00']);
    expect(r.tags).toEqual(['urgent']);
    expect(r.blocks).toEqual(['abc123']);
    expect(r.links).toEqual(['https://x.com/a']);
    const n = parseInline('**bold *it* x** and `code`');
    expect(n[0]).toMatchObject({ t: 'bold' });
    expect(n[2]).toMatchObject({ t: 'code', v: 'code' });
    expect(extractRefs('email me@x.com').mentions).toEqual([]);
  });
  it('knows where each link sits in the text, so it can be edited in place', () => {
    const text = 'see **[docs](https://d.example/a) and https://x.com/b** ok';
    const links: { o: number; n: number; label: string }[] = [];
    const walk = (ns: ReturnType<typeof parseInline>) => ns.forEach((n) => (n.t === 'link' ? links.push(n) : 'c' in n && walk(n.c)));
    walk(parseInline(text));
    expect(links.map((l) => text.slice(l.o, l.o + l.n))).toEqual(['[docs](https://d.example/a)', 'https://x.com/b']);
    // a link's markdown is a bare address only when that reads back as the same link
    expect(linkMarkdown('https://x.com/b', 'https://x.com/b')).toBe('https://x.com/b');
    expect(linkMarkdown('', 'https://x.com/b')).toBe('https://x.com/b');
    expect(linkMarkdown('Docs', 'https://d.example')).toBe('[Docs](https://d.example)');
    expect(linkMarkdown('/settings', '/settings')).toBe('[/settings](/settings)');
    expect(linkMarkdown('https://x.com/a(1)', 'https://x.com/a(1)')).toBe('[https://x.com/a(1)](https://x.com/a(1))');
  });
  it('parses markdown with headings owning sections', () => {
    const m = parseMarkdown('---\ntitle: T\nStatus: Done\n---\n# A\ntext\n## B\nmore\n# C\n');
    expect(m.frontmatter.Status).toBe('Done');
    expect(m.nodes.map((n) => n.text)).toEqual(['A', 'C']);
    expect(m.nodes[0].children.map((n) => n.text)).toEqual(['text', 'B']);
    expect(m.nodes[0].children[1].children.map((n) => n.text)).toEqual(['more']);
  });
  it('writes lines flat, without bullets or indents, for pasting where there is no outline', () => {
    const t = (id: string, text: string, extra: Partial<TreeBlock> = {}, children: TreeBlock[] = []): TreeBlock => ({ id, type: 'text', text, children, ...extra });
    const nodes = [
      t('h', 'Plan', { type: 'heading', level: 2 }),
      t('a', 'First', {}, [t('b', 'Nested', {}, [t('c', 'Deeper')]), t('d', 'Do it', { type: 'task', status: 'todo' })]),
      t('e', 'x = 1', { type: 'code', lang: 'js' }),
      t('f', 'Last'),
    ];
    expect(treeToMarkdown(nodes)).toBe('- ## Plan\n- First\n  - Nested\n    - Deeper\n  - [ ] Do it\n- ```js\n  x = 1\n  ```\n- Last');
    expect(treeToMarkdown(nodes, { flat: true }).trimEnd()).toBe('## Plan\nFirst\n\nNested\n\nDeeper\n\n[ ] Do it\n\n```js\nx = 1\n```\n\nLast');
    // read back, it's the same lines one after another
    expect(parseMarkdown(treeToMarkdown(nodes, { flat: true })).nodes.flatMap(function all(n): string[] { return [n.text, ...n.children.flatMap(all)]; })).toEqual(['Plan', 'First', 'Nested', 'Deeper', 'Do it', 'x = 1', 'Last']);
  });
  it('parses natural dates', () => {
    const now = new Date(2026, 9, 27); // Tue Oct 27 2026
    expect(parseDate('today', now)!.from).toBe('2026-10-27');
    expect(parseDate('tomorrow', now)!.from).toBe('2026-10-28');
    expect(parseDate('friday', now)!.from).toBe('2026-10-30');
    expect(parseDate('next monday', now)!.from).toBe('2026-11-02');
    expect(parseDate('last friday', now)!.from).toBe('2026-10-23');
    expect(parseDate('aug 13', now)!.from).toBe('2027-08-13');
    expect(parseDate('aug 13 2026', now)!.from).toBe('2026-08-13');
    expect(parseDate('q1', now)).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(parseDate('this week', now)).toEqual({ from: '2026-10-26', to: '2026-11-01' });
    expect(parseDate('in 3 days', now)!.from).toBe('2026-10-30');
    expect(parseDate('2026-10-01..2026-10-31', now)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(parseDate('tomorrow 3pm', now)).toEqual({ from: '2026-10-28', to: '2026-10-28', time: { from: 900, to: 900 } });
    expect(parseDate('march', now)!.from).toBe('2027-03-01');
    expect(parseDate('9th', now)!.from).toBe('2026-11-09');
  });
});

describe('stable result order', () => {
  const alive = new Set(['a', 'b', 'c', 'd']);
  const keep = (id: string) => alive.has(id);

  it('keeps shown results in place when an edit makes one the newest', () => {
    expect(stableOrder(['a', 'b', 'c'], ['c', 'a', 'b'], keep)).toEqual(['a', 'b', 'c']);
  });

  it('keeps a result that stops matching where it was', () => {
    expect(stableOrder(['a', 'b', 'c'], ['a', 'c'], keep)).toEqual(['a', 'b', 'c']);
  });

  it('drops deleted results and puts new matches first', () => {
    expect(stableOrder(['a', 'x', 'b'], ['d', 'b', 'a'], keep)).toEqual(['d', 'a', 'b']);
  });
});

describe('task times', () => {
  const at = (ms: number) => vi.spyOn(Date, 'now').mockReturnValue(ms);
  const setup = () => {
    const { ws, store } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'P' });
    return { ws, store, p };
  };

  it('records when a task closes and the stretches it spends in progress', () => {
    const { ws, store, p } = setup();
    try {
      at(1000);
      const t = ws.createBlock({ pageId: p.id }, { type: 'task', text: 'write' });
      at(2000);
      ws.setTaskStatus(t.id, 'inprogress');
      expect(store.block(t.id)!.timeLog).toEqual([[2000, null]]);
      at(5000);
      ws.setTaskStatus(t.id, 'waiting');
      at(9000);
      ws.setTaskStatus(t.id, 'inprogress');
      at(12000);
      ws.setTaskStatus(t.id, 'done');
      expect(store.block(t.id)).toMatchObject({ closedAt: 12000, timeLog: [[2000, 5000], [9000, 12000]] });
      at(20000);
      ws.setTaskStatus(t.id, 'todo');
      expect(store.block(t.id)).toMatchObject({ closedAt: null, timeLog: [[2000, 5000], [9000, 12000]] });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('undo takes the times back with the status', () => {
    const { ws, store, p } = setup();
    try {
      at(1000);
      const t = ws.createBlock({ pageId: p.id }, { type: 'task', text: 'write' });
      at(4000);
      ws.setTaskStatus(t.id, 'inprogress');
      at(8000);
      ws.setTaskStatus(t.id, 'done');
      at(9000);
      ws.undo();
      expect(store.block(t.id)).toMatchObject({ status: 'inprogress', closedAt: null, timeLog: [[4000, null]] });
      ws.redo();
      expect(store.block(t.id)).toMatchObject({ status: 'done', closedAt: 8000, timeLog: [[4000, 8000]] });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('times every path that changes status, and only changes it sees', () => {
    const { ws, store, p } = setup();
    try {
      at(1000);
      const pasted = ws.createBlock({ pageId: p.id }, { type: 'task', status: 'done', text: 'already done' });
      expect(store.block(pasted.id)!.closedAt ?? null).toBeNull();
      const line = ws.createBlock({ pageId: p.id }, { text: 'plain' });
      at(3000);
      ws.updateBlock(line.id, { type: 'task', status: 'inprogress' }); // typing [>]
      at(6000);
      ws.updateBlock(line.id, { type: 'text', status: null }); // back to plain text
      expect(store.block(line.id)!.timeLog).toEqual([[3000, 6000]]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('summarises the times for the checkbox', () => {
    expect(formatDuration(30_000)).toBe('under a minute');
    expect(formatDuration(130 * 60_000)).toBe('2h 10m');
    expect(formatDuration(26 * 3_600_000)).toBe('1d 2h');
    const open = { type: 'task' as const, status: 'inprogress' as const, closedAt: null, timeLog: [[0, 600_000], [3_600_000, null]] as [number, number | null][] };
    expect(taskTimeSummary(open, 'In progress', 3_600_000 + 1_500_000)).toMatch(/^In progress · since .+ · 35m so far$/);
    expect(taskTimeSummary({ ...open, status: 'done', closedAt: 4_000_000, timeLog: [[0, 600_000]] }, 'Done', 9e9)).toMatch(/^Done · .+ · 10m in progress$/);
    expect(taskTimeSummary({ type: 'task', status: 'todo', closedAt: null, timeLog: null }, 'To do', 0)).toBe('To do');
  });
});
