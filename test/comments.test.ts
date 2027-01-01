import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Op } from '../shared/types';
import { acceptSuggestion, addReply, addThread, allThreads, locate, quoteFor, readAs, readMap, setResolved, suggestedText, threadOf, threadsOnPage } from '../shared/comments';
import { runTool } from '../shared/tools';

function mk(node = 'n1', actor = { id: 'u1', name: 'Ada' }, sink: (ops: Op[]) => void = () => {}) {
  const store = new Store();
  const ws = new Workspace(store, new HLC(node), actor, sink, () => [{ id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' }]);
  return { store, ws };
}

function plan(sink?: (ops: Op[]) => void) {
  const { store, ws } = mk('n1', { id: 'u1', name: 'Ada' }, sink);
  ws.createCollection({ id: 'notes', name: 'Notes', order: 'a' });
  const page = ws.createPage({ collectionId: 'notes', title: 'Plan', markdown: '- Ship to **all new sign-ups** by @2026-12-01\n- Run it for 10% of sign-ups\n  - and 10% again later' });
  const [ship, run] = store.childrenOf(page.id, null);
  return { store, ws, page, ship, run };
}

describe('comments stay beside the content', () => {
  it('a thread changes nothing about its line or page: text, markdown, modified time, undo', () => {
    const { store, ws, page, run } = plan();
    const md = ws.pageMarkdown(page.id, { ids: true });
    const before = { page: store.page(page.id)!.updatedAt, line: store.block(run.id)!.updatedAt, sameLine: store.block(run.id) };
    const c = addThread(ws, { blockId: run.id, quote: '10% of sign-ups', text: 'Too few people' });
    addReply(ws, c.id, 'Agreed');
    expect(ws.pageMarkdown(page.id, { ids: true })).toBe(md);
    expect(store.page(page.id)!.updatedAt).toBe(before.page);
    expect(store.block(run.id)).toBe(before.sameLine);
    expect(ws.query('Too few').blocks).toHaveLength(0);
    // ⌘Z takes back the last change to the content, not the note left beside it
    ws.undo();
    expect(threadOf(store, c.id)!.replies).toHaveLength(1);
  });

  it('finds its words again after the line is edited around them, and says when they are gone', () => {
    const { store, ws, run } = plan();
    const c = addThread(ws, { blockId: run.id, quote: '10% of sign-ups', text: 'Too few people' });
    expect(threadOf(store, c.id)!.anchor).toMatchObject({ state: 'words', start: 11 });
    ws.updateBlock(run.id, { text: 'First, run it for 10% of sign-ups, for two weeks' });
    expect(threadOf(store, c.id)!.anchor).toMatchObject({ state: 'words', start: 18 });
    ws.updateBlock(run.id, { text: 'Run it for half of them' });
    const t = threadOf(store, c.id)!;
    expect(t.anchor.state).toBe('detached');
    expect(t.start.quote).toBe('10% of sign-ups');
    expect(threadsOnPage(store, run.pageId)).toHaveLength(1);
  });

  it('matches words quoted as they read, across formatting', () => {
    const { store, ws, ship } = plan();
    const c = addThread(ws, { blockId: ship.id, quote: 'to all new sign-ups by', text: 'Everyone at once?' });
    expect(threadOf(store, c.id)!.anchor.state).toBe('words');
  });

  it('follows its line to another page, and leaves with it when it is deleted', () => {
    const { store, ws, page, run } = plan();
    const other = ws.createPage({ collectionId: 'notes', title: 'Other' });
    addThread(ws, { blockId: run.id, text: 'About this line' });
    ws.moveBlock(run.id, { pageId: other.id });
    expect(threadsOnPage(store, page.id)).toHaveLength(0);
    expect(threadsOnPage(store, other.id)).toHaveLength(1);
    ws.deleteBlock(run.id);
    expect(allThreads(store)).toHaveLength(0);
    ws.undo();
    expect(threadsOnPage(store, other.id)).toHaveLength(1);
  });

  it('two replies written on two devices at once both survive the merge, in either order', () => {
    const opsA: Op[] = [];
    const a = plan((ops) => opsA.push(...ops));
    const c = addThread(a.ws, { blockId: a.run.id, text: 'Start' });
    // a second replica that has everything so far
    const b = mk('n2', { id: 'agent:u1:claude', name: 'Claude' });
    b.store.applyOps(opsA, 'remote');
    const opsB: Op[] = [];
    const wsB = new Workspace(b.store, new HLC('n2'), { id: 'agent:u1:claude', name: 'Claude' }, (ops) => opsB.push(...ops));
    const mark = opsA.length;
    addReply(a.ws, c.id, 'from Ada');
    addReply(wsB, c.id, 'from Claude');
    setResolved(wsB, c.id, true);
    a.store.applyOps(opsB, 'remote');
    b.store.applyOps(opsA.slice(mark), 'remote');
    const texts = (s: Store) => threadOf(s, c.id)!.replies.map((r) => r.text).sort();
    expect(texts(a.store)).toEqual(['from Ada', 'from Claude']);
    expect(texts(b.store)).toEqual(texts(a.store));
    expect(threadOf(a.store, c.id)!.open).toBe(threadOf(b.store, c.id)!.open);
  });

  it('accepting a suggestion is an ordinary edit that resolves the thread, and refuses once its words are gone', () => {
    const { store, ws, run } = plan();
    const c = addThread(ws, { blockId: run.id, quote: '10%', suggest: '50%', text: 'Bigger sample' });
    expect(acceptSuggestion(ws, c.id)).toBe(true);
    expect(store.block(run.id)!.text).toBe('Run it for 50% of sign-ups');
    expect(threadOf(store, c.id)!.open).toBe(false);
    ws.undo();
    expect(store.block(run.id)!.text).toBe('Run it for 10% of sign-ups');
    const d = addThread(ws, { blockId: run.id, quote: 'sign-ups', suggest: 'new accounts', text: 'Our word for it' });
    ws.updateBlock(run.id, { text: 'Run it for 10% of people' });
    expect(acceptSuggestion(ws, d.id)).toBe(false);
    expect(store.block(run.id)!.text).toBe('Run it for 10% of people');
  });
});

describe('comments for agents', () => {
  it('an agent comments on quoted words, reads the thread back with replies, and get_page carries open threads', async () => {
    const { store, ws, page, run } = plan();
    const made = (await runTool(ws, 'add_comment', { block: run.id, quote: '10% of sign-ups', text: 'Too few people', suggestion: '50% of sign-ups' })) as { thread: string };
    await runTool(ws, 'add_comment', { thread: made.thread, text: 'Fine by me' });
    const listed = (await runTool(ws, 'list_comments', { page: 'Plan' })) as { total: number; threads: { quote: string; suggestion: string; comments: { text: string }[] }[] };
    expect(listed.total).toBe(1);
    expect(listed.threads[0]).toMatchObject({ quote: '10% of sign-ups', suggestion: '50% of sign-ups' });
    expect(listed.threads[0].comments.map((c) => c.text)).toEqual(['Too few people', 'Fine by me']);
    const read = (await runTool(ws, 'get_page', { page: page.id })) as { markdown: string; comments: unknown[] };
    expect(read.comments).toHaveLength(1);
    expect(read.markdown).not.toContain('Too few');
    await runTool(ws, 'resolve_comment', { thread: made.thread });
    expect(threadsOnPage(store, page.id)).toHaveLength(0);
    expect(((await runTool(ws, 'get_page', { page: page.id })) as { comments?: unknown[] }).comments).toBeUndefined();
  });

  it('a quote that is not in the line is refused with the line as it reads', async () => {
    const { ws, run } = plan();
    await expect(runTool(ws, 'add_comment', { block: run.id, quote: 'twenty percent', text: 'x' })).rejects.toThrow(/doesn't contain "twenty percent".*Run it for 10% of sign-ups/s);
  });

  it('a read-only connection can read threads but not comment', async () => {
    const { ws, run } = plan();
    addThread(ws, { blockId: run.id, text: 'Hello' });
    ws.readOnly = true;
    expect(((await runTool(ws, 'list_comments', {}, {}, { readOnly: true })) as { total: number }).total).toBe(1);
    await expect(runTool(ws, 'add_comment', { block: run.id, text: 'x' }, {}, { readOnly: true })).rejects.toThrow(/read-only/);
  });
});

describe('the words a thread is about', () => {
  const line = 'Ship to **all new sign-ups** by @2026-12-01, see [the plan](https://x.test/p) and [[Start here]] #launch';

  it('are kept as the line reads: no marks, a link as its label, a page link as its title, other tokens as written', () => {
    expect(readAs(line)).toBe('Ship to all new sign-ups by @2026-12-01, see the plan and Start here #launch');
    expect(readAs('a \\*star\\* and `code` and @nobody')).toBe('a *star* and code and @nobody');
  });

  it('are found wherever they sit in the stored text, across formatting and tokens', () => {
    const hit = locate(line, 'sign-ups by @2026-12-01, see the plan')!;
    expect(line.slice(hit.start, hit.end)).toBe('sign-ups** by @2026-12-01, see [the plan](https://x.test/p)');
    // a place inside a token is the whole token
    const part = locate(line, 'Start')!;
    expect(line.slice(part.start, part.end)).toBe('[[Start here]]');
  });

  it('take the nearest of several places', () => {
    const text = 'one two one two one';
    expect(locate(text, 'one', 0)!.start).toBe(0);
    expect(locate(text, 'one', 9)!.start).toBe(8);
    expect(locate(text, 'one', 99)!.start).toBe(16);
  });

  it('can be quoted with the markdown they were copied with', () => {
    expect(quoteFor(line, '**all new sign-ups** by')).toBe('all new sign-ups by');
    expect(quoteFor(line, 'all new sign-ups by')).toBe('all new sign-ups by');
    expect(quoteFor(line, '[the plan](https://x.test/p) and [[Start here]]')).toBe('the plan and Start here');
    expect(quoteFor(line, 'nothing like it')).toBeNull();
  });

  it('survive someone making a word of them bold', () => {
    const { store, ws, run } = plan();
    const c = addThread(ws, { blockId: run.id, quote: 'for 10% of sign-ups', text: 'x' });
    ws.updateBlock(run.id, { text: 'Run it for **10%** of sign-ups' });
    expect(threadOf(store, c.id)!.anchor.state).toBe('words');
  });

  it('a suggestion replaces them where they are stored, taking the marks around them along', () => {
    const { store, ws, ship } = plan();
    // from inside the bold to after it: the bold goes with what it wrapped
    const c = addThread(ws, { blockId: ship.id, quote: 'all new sign-ups by @2026-12-01', suggest: 'everyone by @2026-12-08', text: 'x' });
    expect(acceptSuggestion(ws, c.id)).toBe(true);
    expect(store.block(ship.id)!.text).toBe('Ship to everyone by @2026-12-08');
    ws.undo();
    // part of the bold: no way to replace it and leave the marks paired, so it isn't offered
    const d = addThread(ws, { blockId: ship.id, quote: 'new sign-ups by', suggest: 'accounts by', text: 'x' });
    expect(suggestedText(threadOf(store, d.id)!)).toBeNull();
    // inside the bold: the marks stay around it
    const e = addThread(ws, { blockId: ship.id, quote: 'new', suggest: 'fresh', text: 'x' });
    expect(suggestedText(threadOf(store, e.id)!)).toBe('Ship to **all fresh sign-ups** by @2026-12-01');
  });

  it('a line with a query or an embed takes comments on the whole line only', () => {
    expect(readMap('before {{query @todo}} after').opaque).toBe(true);
    expect(readMap(line).opaque).toBe(false);
  });
});

describe('a line’s marker', () => {
  it('says how many threads are open on it and who started the first', () => {
    const { store, ws, run } = plan();
    expect(store.openThreadMark(run.id)).toBe('');
    const first = addThread(ws, { blockId: run.id, text: 'one' });
    addThread(ws, { blockId: run.id, text: 'two' });
    expect(store.openThreadMark(run.id)).toBe('2|u1');
    setResolved(ws, first.id, true);
    expect(store.openThreadMark(run.id)).toBe('1|u1');
  });
});
