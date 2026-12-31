import { expect, it } from 'vitest';
import { acceptSuggestion, addReply, threadsOnPage } from '../shared/comments';
import { buildDeck } from '../shared/slides';
import { parseChart } from '../shared/rich';
import { liveData } from '../src/ui/rich/liveChart';
import { sampleWorkspace } from '../src/home/demo';
import { voteTitle } from '../src/home/poll';

const me = { id: 'local', name: 'Me', handle: 'me', role: 'owner' } as const;

it('keeps project status separate from tasks on linked journal lines', () => {
  const { ws, store, collection, workshop, task } = sampleWorkspace(me);
  expect(collection.views[0]).toMatchObject({ type: 'board', groupFieldId: 'status' });
  expect(store.pagesIn(collection.id)).toHaveLength(6);
  expect(ws.query('@todo @linkto="Workshop"').blocks.map(b => b.id)).toContain(task.id);
  ws.toggleTask(task.id);
  expect(store.page(workshop.id)?.props.status).toBe('active');
  ws.setProp(workshop.id, 'Status', 'Planned');
  expect(store.page(workshop.id)?.props.status).toBe('planned');
  expect(store.block(task.id)?.status).toBe('done');
  expect(ws.query('#planning').blocks.length).toBeGreaterThan(0);
});

it('uses real anchored comments, including resolution, undo and reset', () => {
  const { ws, store, journal, task } = sampleWorkspace(me);
  const thread = threadsOnPage(store, journal.id).find(t => t.block?.id === task.id)!;
  expect(thread.anchor.state).toBe('words');
  addReply(ws, thread.id, 'Thanks!');
  expect(acceptSuggestion(ws, thread.id)).toBe(true);
  expect(store.block(task.id)?.text).toContain('12 seats');
  expect(threadsOnPage(store, journal.id).map(t => t.id)).not.toContain(thread.id);
  ws.undo();
  expect(store.block(task.id)?.text).toBe(task.text);
  const fresh = sampleWorkspace(me);
  expect(threadsOnPage(fresh.store, fresh.journal.id)[0].replies).toHaveLength(0);
});

it('brings back what someone asked for two weeks ago, linked to the line it was said on', () => {
  const { store, journal, catchUp, asked } = sampleWorkspace(me);
  const thread = threadsOnPage(store, journal.id).find(t => t.block?.id === catchUp.id)!;
  expect(thread.start.text).toContain(`((${asked.id}))`);
  expect(asked.text).toBe('Wants to run the next workshop');
  expect(asked.pageId).not.toBe(journal.id);
  // A comment, so the meeting's own line is as it was written.
  expect(store.block(catchUp.id)?.text).toBe('09:30  One-to-one with [[Maya]]');
});

it('adds the passport task as the agent, before it runs out and before the flight', () => {
  const { ws, store, planTrip } = sampleWorkspace(me);
  expect(store.pageByTitle('Lisbon')).toBeUndefined();
  const { page, task } = planTrip();
  expect(planTrip()).toEqual({ page, task });
  const day = (text: string) => text.match(/@(\d{4}-\d\d-\d\d)/)![1];
  const expires = store.blocksOfPage(store.pageByTitle('Household')!.id).find(b => b.text.startsWith('Passport'))!;
  const due = day(store.block(task)!.text);
  const flight = day(store.childrenOf(page, null)[0].text);
  expect(due < day(expires.text) && day(expires.text) < flight).toBe(true);
  expect(threadsOnPage(store, page)[0].start.text).toContain('[[Household]]');
  expect(store.block(task)?.createdBy).toBe('agent:ahead');
  expect(ws.query('@todo').blocks.map(b => b.id)).toContain(task);
});

it('presents the sample board as a live chart and keeps reminders in speaker notes', () => {
  const { store, ws, update, workshop } = sampleWorkspace(me);
  const deck = buildDeck(store, update.id);
  expect(deck.slides).toHaveLength(4);
  const slide = deck.slides[1];
  expect(slide.notes.map(n => n.text)).toEqual(['Ask Maya which project needs another pair of hands.']);
  expect(slide.lines).toHaveLength(1);
  expect(slide.lines[0]).toMatchObject({ type: 'code', lang: 'chart' });
  const live = parseChart(slide.lines[0].text).live!;
  expect(live.by).toBe('Status');
  const read = () => liveData(ws, live, update.id, true);
  expect(read().series[0].values).toEqual([2, 2, 2]);
  expect(read().groups?.get('In progress')).toContainEqual({
    title: 'Workshop',
    fields: [{ label: 'Owner', value: 'Me' }, { label: 'Due date', value: expect.any(String) }, { label: 'Tags', value: '#planning' }],
  });
  ws.setProp(workshop.id, 'Status', 'Planned');
  const changed = read();
  expect(changed.series[0].values).toEqual([3, 1, 2]);
  expect(changed.groups?.get('Planned')?.map(row => row.title)).toContain('Workshop');
  expect(changed.groups?.get('In progress')?.map(row => row.title)).toEqual(['Welcome pack']);
});

it('only includes explicitly selected detail on the live stage', () => {
  const { ws, update } = sampleWorkspace(me);
  const spec = parseChart('query: @"Projects" @page\nby: Status').live!;
  const withOwner = { ...spec, details: ['Owner'] };
  expect(liveData(ws, spec, update.id, true).groups).toBeUndefined();
  expect(liveData(ws, withOwner, update.id, false).groups).toBeUndefined();
  const items = liveData(ws, withOwner, update.id, true).groups?.get('Planned');
  expect(items).toHaveLength(2);
  expect(items).toContainEqual({ title: 'Discussion host', fields: [{ label: 'Owner', value: 'Maya' }] });
});

it('keeps individual contributions for a sum and excludes pages with no numeric value', () => {
  const { ws } = sampleWorkspace(me);
  const c = ws.createCollection({ name: 'Estimates', fields: [{ id: 'days', type: 'number', label: 'Days' }] });
  for (const [title, days] of [['A', 3], ['B', 5], ['C', undefined]] as const) {
    ws.createPage({ title, collectionId: c.id, props: days ? { days } : {} });
  }
  const spec = parseChart('column\nquery: @Estimates @page\nsum: Days\ndetails: Days').live!;
  const data = liveData(ws, spec, null, true);
  expect(data.series[0].values).toEqual([8]);
  expect(data.groups?.get('Estimates')).toHaveLength(2);
  expect(data.groups?.get('Estimates')).toContainEqual({ title: 'B', fields: [{ label: 'Days', value: '5' }] });
});

it('presents the same working ballot on the final slide and in the Discussion host card', () => {
  const { store, update, discussion, collection } = sampleWorkspace(me);
  const poll = store.blocksOfPage(discussion.id).find(b => b.type === 'artifact')!;
  expect(poll.text).toBe(voteTitle);
  expect(poll.html).toContain('sample:vote');
  expect(buildDeck(store, update.id).slides.at(-1)?.images).toContainEqual(
    expect.objectContaining({ type: 'artifact', html: poll.html }),
  );
  expect(collection.views[0].fieldIds).toContain('vote');
  expect(store.page(discussion.id)?.props.vote).toBe('Vote open');
});

it('shows the meeting attendees as native People links above the sample recap', () => {
  const { store, summary, ws } = sampleWorkspace(me);
  const meeting = store.block(summary.parentId)!;
  expect(meeting.text).toContain('Weekly planning · [[Maya]], [[Jo]]');
  expect(store.pagesIn(store.collectionByName('People')!.id)).toHaveLength(2);
  expect(ws.query('@linkto="Jo"').blocks.map(b => b.id)).toContain(meeting.id);
});

it('keeps every agent comment in the sample inbox and clears assignments on reset', async () => {
  const { deviceActivity, inboxItems } = await import('../shared/inbox');
  const { assignThread } = await import('../shared/comments');
  const { store, ws, task } = sampleWorkspace(me);
  const events = deviceActivity(store, 0).events;
  expect(inboxItems(store, events)).toHaveLength(4);
  expect(deviceActivity(store, events.at(-1)!.n).events).toHaveLength(0);
  const thread = store.threadStarts({ blockId: task.id })[0];
  assignThread(ws, thread.id, 'agent:planning');
  expect(store.comments.get(thread.id)?.assignee).toBe('agent:planning');
  const reset = sampleWorkspace(me);
  expect(reset.store.threadStarts({ blockId: reset.task.id })[0].assignee).toBeFalsy();
});

it('nests the workshop example under real, foldable headings', () => {
  const { store, notes } = sampleWorkspace(me);
  const sections = store.childrenOf(notes.id, null);
  expect(sections.map(b => b.type)).toEqual(['heading', 'heading', 'heading']);
  expect(store.childrenOf(notes.id, sections[1].id)[0].text).toContain('Small groups');
});

it('replays workspace tools once, reading the visitor’s edits and writing real task and artifact blocks', async () => {
  const { projectExample } = await import('../src/home/project');
  const { ws, store, collection, notes } = sampleWorkspace(me);
  const prep = store.childrenOf(notes.id, null)[0];
  ws.createBlock({ pageId: notes.id, parentId: prep.id }, { text: 'Bring a projector' });
  const before = ws.pageMarkdown(notes.id);
  const create = projectExample(ws, notes.id, collection.id);
  const [id, repeated] = await Promise.all([create(), create()]);
  expect(id).toBe(repeated);
  expect(store.pagesIn(collection.id)).toHaveLength(7);
  expect(store.page(id)?.props.status).toBe('planned');
  const [heading] = store.childrenOf(id, null);
  expect(heading).toMatchObject({ type: 'heading', level: 2 });
  const tasks = store.childrenOf(id, heading.id);
  expect(tasks).toHaveLength(4);
  expect(tasks.map(b => b.text)).toContain('Bring a projector');
  expect(tasks.every(b => b.type === 'task' && b.status === 'todo')).toBe(true);
  expect(store.blocksOfPage(id).find(b => b.type === 'artifact')?.html).toContain('sample:vote');
  expect(ws.pageMarkdown(notes.id)).toBe(before);
  ws.toggleTask(tasks[0].id);
  expect(await create()).toBe(id);
  expect(store.block(tasks[0].id)?.status).toBe('done');
});
