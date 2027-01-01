import { describe, expect, it } from 'vitest';
import { addReply, addThread, assignThread, commentAssignees, mentionedAssignees, setResolved, threadOf } from '../shared/comments';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { runTool } from '../shared/tools';
import type { Member, Op } from '../shared/types';
import { Workspace } from '../shared/workspace';
import { assignedComments, DEFAULT_PREFS } from '../src/ui/taskList';

function setup() {
  const ada: Member = { id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' };
  const lin: Member = { id: 'u2', name: 'Lin', handle: 'lin', role: 'member' };
  const atlas: Member = { id: 'agent:u1:atlas', name: 'Atlas', handle: 'atlas', role: 'member', isAgent: true };
  const members: Member[] = [ada, lin, atlas, { id: 'u3', name: 'Reader', handle: 'read', role: 'reader' }];
  const store = new Store();
  const batches: Op[][] = [];
  const clock = new HLC('comments');
  const workspace = (actor: Member) => new Workspace(store, clock, actor, ops => batches.push(ops), () => members);
  const ws = workspace(ada);
  const agent = workspace(atlas);
  ws.createCollection({ id: 'notes', name: 'Notes', order: 'a' });
  const page = ws.createPage({ collectionId: 'notes', title: 'Guide', markdown: '- Print 400 copies #launch' });
  const line = store.childrenOf(page.id, null)[0];
  batches.length = 0;
  return { ada, lin, atlas, members, ws, agent, store, page, line, batches };
}

describe('one thread, one assignment', () => {
  it('applies a role change to an already running agent, including after its own restriction clears', async () => {
    const { ws, store, atlas, page } = setup();
    const agent = new Workspace(store, ws.clock, atlas, () => {}, ws.getMembers, () => ws.readOnly);
    ws.readOnly = true;
    agent.readOnly = false;
    const review = () => runTool(agent, 'add_comment', { page: page.id, text: 'Please review', assign: 'me' });
    await expect(review()).rejects.toThrow(/read.only/i);
    expect(store.comments.size).toBe(0);
    agent.readOnly = true;
    ws.readOnly = false;
    await expect(review()).rejects.toThrow(/read.only/i);
    agent.readOnly = false;
    await review();
    expect(store.comments.size).toBe(1);
  });

  it('hands a review to the calling agent and back to its principal in one reply, with no task or content changes', async () => {
    const { ws, agent, store, atlas, ada, page, line, batches } = setup();
    const start = addThread(ws, { blockId: line.id, text: 'Check the quantity', quote: '400 copies' });
    assignThread(ws, start.id, atlas.id);
    expect(await runTool(agent, 'list_comments', { for: 'me' }, {}, { readOnly: true })).toMatchObject({
      total: 1, threads: [{ thread: start.id, assignee: { id: atlas.id, handle: 'atlas', isAgent: true } }],
    });
    expect(await runTool(ws, 'list_comments', { for: 'me' })).toMatchObject({ total: 0 });
    const before = batches.length;
    const result = await runTool(agent, 'add_comment', { thread: start.id, assign: 'me', text: 'Approve 500?' });
    expect(result).toMatchObject({ thread: start.id, assignee: { id: ada.id, name: 'Ada', handle: 'ada', isAgent: false } });
    expect(batches).toHaveLength(before + 1);
    expect(batches.at(-1)).toHaveLength(2);
    expect(batches.flat().every(op => op.k === 'comment')).toBe(true);
    expect(await runTool(agent, 'list_comments', { for: 'me' })).toMatchObject({ total: 0 });
    expect(await runTool(agent, 'get_page', { page: page.id })).toMatchObject({ comments: [{ assignee: { id: ada.id } }] });
    const [t] = assignedComments(ws, ada.id, DEFAULT_PREFS).mine;
    expect(t.replies[0].assignee).toBeUndefined();
    expect(t.replies[0].createdBy).toBe(atlas.id);
    expect(t.start.createdBy).toBe(ada.id);
    expect(store.block(line.id)).toBe(line);
    expect(store.blocks.size).toBe(1);
    expect(ws.query('@todo').total).toBe(0);
    setResolved(ws, t.id, true);
    expect(assignedComments(ws, ada.id, DEFAULT_PREFS).mine).toEqual([]);
    expect(await runTool(agent, 'list_comments', { for: '@ADA', status: 'resolved' })).toMatchObject({ total: 1 });
    expect(() => assignThread(ws, t.id, null)).toThrow(/open thread/);
    const reply = addReply(ws, t.id, 'One more question');
    expect(threadOf(store, t.id)).toMatchObject({ open: true, start: { assignee: ada.id } });
    assignThread(ws, reply.id, null);
    expect(await runTool(agent, 'list_comments', {})).toMatchObject({ threads: [{ assignee: null }] });
  });

  it('filters before counting and limiting, distinguishes identical client handles and never treats @me as a keyword', async () => {
    const { ws, agent, members, atlas, lin, page, line } = setup();
    members.push({ ...lin, id: 'literal', handle: 'me' });
    await runTool(agent, 'add_comment', { page: page.id, assign: '@me', text: 'For the literal handle' });
    await runTool(agent, 'add_comment', { block: line.id, assign: '@Atlas', text: 'For Atlas' });
    await runTool(agent, 'add_comment', { block: line.id, assign: 'me', text: 'For Ada' });
    await runTool(agent, 'add_comment', { page: page.id, assign: 'lin', text: 'For Lin' });
    expect(await runTool(agent, 'list_comments', { page: 'Guide', for: '@me' })).toMatchObject({ total: 1, threads: [{ assignee: { id: 'literal' } }] });
    expect(await runTool(ws, 'list_comments', { for: 'me', limit: 0 })).toEqual({ total: 1, threads: [] });
    expect(await runTool(ws, 'list_comments', { for: 'lin' })).toMatchObject({ total: 1, threads: [{ assignee: { id: lin.id } }] });
    members.push({ ...atlas, id: 'agent:u2:atlas' });
    await expect(runTool(agent, 'list_comments', { for: '@atlas' })).rejects.toThrow(/Ambiguous/);
    await expect(runTool(agent, 'add_comment', { page: page.id, assign: 'atlas', text: 'Which?' })).rejects.toThrow(/Ambiguous/);
    expect(await runTool(agent, 'list_comments', { page: page.id, for: 'me', limit: 1 })).toMatchObject({ total: 1, threads: [{ assignee: { id: atlas.id } }] });
  });

  it('offers only unambiguous mentions of editors and their agents, excluding code and plain email addresses', () => {
    const { atlas, members, lin } = setup();
    const text = '@LIN, ask @atlas or @read. Try `@ada` or help@ada';
    expect(mentionedAssignees(text, members)).toEqual([lin, atlas]);
    members.push({ ...atlas, id: 'agent:u2:atlas' });
    expect(mentionedAssignees(text, members)).toEqual([lin]);
  });

  it('rejects invalid targets before creating a comment, appending a reply or reopening a thread', async () => {
    const { ws, agent, page, members, ada, store, batches } = setup();
    const start = addThread(ws, { pageId: page.id, text: 'Review', assignee: ada.id });
    setResolved(ws, start.id, true);
    batches.length = 0;
    for (const assign of [null, 42, '', ' ', '@unknown', '@read', ada.id]) {
      await expect(runTool(agent, 'add_comment', { thread: start.id, text: 'No', assign })).rejects.toThrow();
      await expect(runTool(agent, 'add_comment', { page: page.id, text: 'No', assign })).rejects.toThrow();
    }
    for (const args of [{ for: null }, { for: '' }, { for: 'unknown' }, { status: 'closed' }, { limit: -1 }]) {
      await expect(runTool(agent, 'list_comments', args)).rejects.toThrow();
    }
    await expect(runTool(agent, 'add_comment', { page: page.id, thread: start.id, text: 'No', assign: 'me' })).rejects.toThrow(/exactly one/);
    members.shift();
    expect(commentAssignees(members).map(m => m.id)).toEqual(['u2']);
    await expect(runTool(agent, 'add_comment', { thread: start.id, text: 'No', assign: 'me' })).rejects.toThrow(/workspace editor/);
    expect(batches).toEqual([]);
    expect(threadOf(store, start.id)).toMatchObject({ open: false, replies: [], start: { assignee: ada.id } });
  });

  it('honours both connection and workspace read-only guards', async () => {
    const { ws, agent, page, ada, store } = setup();
    const t = addThread(ws, { pageId: page.id, text: 'Review' });
    await expect(runTool(agent, 'add_comment', { thread: t.id, assign: 'me', text: 'No' }, {}, { readOnly: true })).rejects.toThrow(/read-only/);
    ws.readOnly = true;
    expect(() => assignThread(ws, t.id, ada.id)).toThrow(/read.only/i);
    expect(() => setResolved(ws, t.id, true)).toThrow(/read.only/i);
    expect(threadOf(store, t.id)).toMatchObject({ open: true, replies: [] });
    expect(store.comment(t.id)?.assignee).toBeUndefined();
  });

  it('filters Tasks by assignment and source, following moves, archiving, resolution and deletion', () => {
    const { ws, page, line, ada, atlas } = setup();
    const t = addThread(ws, { blockId: line.id, text: 'Review price', assignee: ada.id });
    addReply(ws, t.id, 'Printer discount');
    addThread(ws, { pageId: page.id, text: 'Page review', assignee: atlas.id });
    addThread(ws, { pageId: page.id, text: '@ada is only a mention' });
    const tasks = (prefs: Partial<typeof DEFAULT_PREFS> = {}) => assignedComments(ws, ada.id, { ...DEFAULT_PREFS, ...prefs });
    expect(tasks().mine.map(t => t.id)).toEqual([t.id]);
    expect(tasks().others).toHaveLength(1);
    expect(tasks({ who: 'me' }).others).toEqual([]);
    expect(tasks({ tab: 'open', who: 'meun', refine: 'discount #launch' }).mine).toHaveLength(1);
    expect(tasks({ refine: '@sort=due' }).mine).toHaveLength(1);
    expect(tasks({ refine: 'Guide copies' }).mine).toHaveLength(1);
    for (const prefs of [{ who: 'un' }, { tab: 'done' }, { tab: 'upcoming' }, { flag: 'important' }, { refine: 'missing' }, { coll: 'projects' }] as const)
      expect(tasks(prefs)).toEqual({ mine: [], others: [] });
    ws.createCollection({ id: 'projects', name: 'Projects', order: 'b' });
    const dest = ws.createPage({ collectionId: 'projects', title: 'Printing' });
    ws.moveBlock(line.id, { pageId: dest.id, parentId: null });
    expect(tasks({ coll: 'projects' }).mine[0].pageId).toBe(dest.id);
    ws.updatePage(dest.id, { archivedAt: Date.now() });
    expect(tasks().mine).toEqual([]);
    expect(tasks({ refine: '@archived' }).mine).toHaveLength(1);
    ws.deleteBlock(line.id);
    ws.trashPage(page.id);
    expect(tasks({ refine: '@archived OR NOT @archived' })).toEqual({ mine: [], others: [] });
  });
});
