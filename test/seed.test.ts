import { describe, it, expect, afterEach, vi } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Member, Op } from '../shared/types';
import { extractRefs } from '../shared/inline';
import { todayIso } from '../shared/dates';
import { ensureBasics, eraseWorkspace, removeStarterContent, seedWorkspace, SEED_SETS, starterContent } from '../shared/seed';
import { NOTES_COLLECTION } from '../shared/seed/basics';
import { AGENTS_COLLECTION, AGENT_FIELDS, agentConfig } from '../shared/agents';

vi.mock('../shared/identity', () => ({ storageNamespace: 'garden' }));

const members: Member[] = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' }];

function mk(sink: (ops: Op[]) => void = () => {}) {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, sink, () => members);
  return { store, ws };
}

const titles = (store: Store) => store.livePages().filter((p) => !p.journalDate).map((p) => p.title).sort();
const collections = (store: Store) => store.liveCollections().map((c) => c.name).sort();

afterEach(() => vi.useRealTimers());

describe('starter content', () => {
  it('the tutorial marks everything it creates, and every link in it leads somewhere', () => {
    const { store, ws } = mk();
    seedWorkspace(ws, 'tutorial');
    expect(collections(store)).toEqual(['Agents', 'Books', 'Journal', 'Notes', 'Tutorial']);
    expect(store.setting('defaultCollection')).toBe(NOTES_COLLECTION);
    for (const p of store.livePages()) expect(p.seed).toBe('tutorial');
    for (const b of store.blocks.values()) expect(b.seed).toBe('tutorial');
    // the basics and the settings aren't starter content
    for (const id of ['journal', AGENTS_COLLECTION, NOTES_COLLECTION]) expect(store.collection(id)?.seed ?? null).toBeNull();
    for (const s of store.settings.values()) expect(s.seed ?? null).toBeNull();

    for (const b of store.blocks.values()) {
      const r = extractRefs(b.text);
      for (const t of r.pages) expect(store.pageByTitle(t), `[[${t}]] in “${b.text}”`).toBeTruthy();
      for (const id of r.blocks) expect(store.block(id), `((${id}))`).toBeTruthy();
    }
    // the queries the lessons show find something
    expect(ws.query('@todo @collection=Tutorial').blocks.length).toBeGreaterThan(10);
    expect(ws.query('@Books.Status=Reading', { mode: 'pages' }).pages.map((p) => p.title)).toEqual(['The Left Hand of Darkness']);
    expect(ws.query('@todo @overdue').blocks.length).toBe(1);
    expect(starterContent(store)).toEqual({ tutorial: 12, sample: 0 });
  });

  it('the sample is a work life: meetings under people in the journal, notes on each person, a board, a summarizer that is off', () => {
    const { store, ws } = mk();
    seedWorkspace(ws, 'sample');
    for (const p of store.livePages()) expect(p.seed).toBe('sample');
    for (const b of store.blocks.values()) expect(b.seed).toBe('sample');
    for (const b of store.blocks.values()) {
      const r = extractRefs(b.text);
      for (const t of r.pages) expect(store.pageByTitle(t), `[[${t}]] in “${b.text}”`).toBeTruthy();
      for (const id of r.blocks) expect(store.block(id), `((${id}))`).toBeTruthy();
    }

    // today's meetings: top-level journal lines naming people, with notes under them
    const people = store.collectionByName('People')!;
    const isPerson = (t: string) => store.pageByTitle(t)?.collectionId === people.id;
    const meetings = store.childrenOf(ws.journal(todayIso(), 'u1').id, null).filter((b) => extractRefs(b.text).pages.some(isPerson));
    expect(meetings.length).toBe(4);
    for (const m of meetings) expect(store.childrenOf(m.pageId, m.id).length).toBeGreaterThan(2);
    // earlier days have meetings with the same people
    const days = store.livePages().filter((p) => p.journalDate && p.journalDate < todayIso());
    expect(days.length).toBeGreaterThanOrEqual(5);

    // each person's open loops point at tasks in those meetings
    for (const p of store.pagesIn(people.id)) {
      const md = ws.pageMarkdown(p.id, { frontmatter: false });
      for (const h of ['Their goals', 'What they expect from me', 'Open loops', 'Timeline']) expect(md, p.title).toContain(h);
      const loops = store.blocksOfPage(p.id).filter((b) => /^\(\([^)]+\)\)$/.test(b.text));
      expect(loops.length, p.title).toBeGreaterThan(0);
      for (const l of loops) expect(store.block(extractRefs(l.text).blocks[0])?.type).toBe('task');
    }

    // the board has a column for each status, and a project in most
    expect(ws.query('@Projects.Status=Blocked', { mode: 'pages' }).pages.map((p) => p.title)).toEqual(['SSO and audit log']);
    expect(ws.query('@Projects.Status="In progress"', { mode: 'pages' }).pages.length).toBe(3);

    const agent = store.pageByTitle('People summarizer')!;
    expect(agent.collectionId).toBe(AGENTS_COLLECTION);
    expect(agent.props[AGENT_FIELDS.enabled]).toBe(false);
    expect(agentConfig(store, 'w', agent).spec).toEqual({ kind: 'weekly', days: [1, 2, 3, 4, 5], minute: 18 * 60 });

    removeStarterContent(ws, ['sample']);
    expect(titles(store)).toEqual([]);
    expect(store.childrenOf(ws.journal(todayIso(), 'u1').id, null)).toEqual([]);
  });

  it('removing the tutorial keeps what the person made', () => {
    const { store, ws } = mk();
    seedWorkspace(ws, 'tutorial');
    const start = store.pageByTitle('Start here')!;
    const journal = ws.journal(todayIso(), 'u1');
    const [tutorialLine] = store.childrenOf(journal.id, null);
    // their own writing: a note, a book, a journal line, a line under the tutorial's journal line, a sub-page of a lesson
    const note = ws.createPage({ title: 'Groceries', markdown: '- eggs' });
    ws.createPage({ collectionId: store.collectionByName('Books')!.id, title: 'Dune', props: { Author: 'Frank Herbert' } });
    ws.insertMarkdown(journal.id, '- Had a good day');
    ws.createBlock({ pageId: journal.id, parentId: tutorialLine.id }, { text: 'Lesson one done' });
    const sub = ws.createPage({ collectionId: start.collectionId, title: 'My lesson notes', parentId: start.id });
    // ticking a tutorial task doesn't make it theirs
    ws.toggleTask(store.flatten(start.id).find((x) => x.block.type === 'task')!.block.id);

    const { pages } = removeStarterContent(ws, ['tutorial']);
    expect(pages).toBe(12);
    expect(titles(store)).toEqual(['Dune', 'Groceries', 'My lesson notes']);
    expect(store.page(note.id)?.collectionId).toBe(NOTES_COLLECTION);
    // Books stays because Dune lives there; Tutorial still holds their sub-page, now at the top level
    expect(collections(store)).toEqual(['Agents', 'Books', 'Journal', 'Notes', 'Tutorial']);
    expect(store.page(sub.id)?.parentId).toBeNull();
    // the tutorial's journal line stays because they wrote under it; their own line stays
    expect(store.childrenOf(journal.id, null).map((b) => b.text)).toEqual([tutorialLine.text, 'Had a good day']);
    expect(store.setting('pins')).toEqual([]);
    expect(starterContent(store).tutorial).toBe(0);
    // pages are in the trash, not gone
    expect(store.pages.get(start.id)?.deleted).toBe(true);
  });

  it('removing the tutorial from an untouched workspace leaves only the basics', () => {
    const { store, ws } = mk();
    seedWorkspace(ws, 'tutorial');
    removeStarterContent(ws);
    expect(titles(store)).toEqual([]);
    expect(collections(store)).toEqual(['Agents', 'Journal', 'Notes']);
    expect(store.childrenOf(ws.journal(todayIso(), 'u1').id, null)).toEqual([]);
    expect(ws.defaultCollection()?.id).toBe(NOTES_COLLECTION);
  });

  it('the tutorial and the sample data come and go independently', () => {
    const { store, ws } = mk();
    seedWorkspace(ws, 'tutorial');
    seedWorkspace(ws, 'sample');
    const counts = starterContent(store);
    expect(counts.tutorial).toBe(12);
    expect(counts.sample).toBeGreaterThan(5);
    removeStarterContent(ws, ['sample']);
    expect(starterContent(store)).toEqual({ tutorial: 12, sample: 0 });
    expect([...store.plugins.values()].filter((p) => !p.deleted)).toEqual([]);
    expect(collections(store)).toEqual(['Agents', 'Books', 'Journal', 'Notes', 'Tutorial']);
  });

  it('leaves a user-written Welcome to Sage and nearby notes alone', () => {
    const { store, ws } = mk();
    ensureBasics(ws);
    ws.createPage({ title: 'Welcome to Sage' });
    ws.createPage({ title: 'My notes' });
    removeStarterContent(ws);
    expect(titles(store)).toEqual(['My notes', 'Welcome to Sage']);
  });

  it('finds the sample in workspaces made before starter content was marked', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T09:00:00Z'));
    const { store, ws } = mk();
    // the old seed: the same content, unmarked
    ws.transact(() => {
      ensureBasics(ws);
      SEED_SETS.sample.build(ws);
      // Reproduce the exact historical marker, before samples gained explicit seed tags.
      ws.updatePage(store.pageByTitle('Welcome to Sage')!.id, { title: 'Welcome to Garden' });
    });
    expect(starterContent(store).sample).toBeGreaterThan(5);
    vi.setSystemTime(new Date('2026-10-01T09:05:00Z'));
    ws.createPage({ collectionId: store.collectionByName('Projects')!.id, title: 'My real project' });
    ws.insertMarkdown(ws.journal(todayIso(), 'u1').id, '- Mine');

    removeStarterContent(ws);
    expect(titles(store)).toEqual(['My real project']);
    expect(collections(store)).toEqual(['Agents', 'Journal', 'Notes', 'Projects']);
    expect(store.childrenOf(ws.journal(todayIso(), 'u1').id, null).map((b) => b.text)).toEqual(['Mine']);
  });

  it('erasing empties the workspace but keeps the basics, and syncs like any edit', () => {
    const sent: Op[] = [];
    const { store, ws } = mk((ops) => sent.push(...ops));
    seedWorkspace(ws, 'sample');
    ws.createPage({ title: 'Mine' });
    const replica = new Store();
    replica.applyOps(sent, 'remote');
    sent.length = 0;

    eraseWorkspace(ws);
    expect(titles(store)).toEqual([]);
    expect(collections(store)).toEqual(['Agents', 'Journal', 'Notes']);
    for (const p of store.livePages()) expect(store.childrenOf(p.id, null)).toEqual([]);
    expect(store.setting('pins')).toEqual([]);

    replica.applyOps(sent, 'remote');
    expect(titles(replica)).toEqual([]);
    expect(collections(replica)).toEqual(['Agents', 'Journal', 'Notes']);
  });
});
