import { describe, it, expect, vi } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Member } from '../shared/types';
import { filterPages, filteredFields, searchTerms } from '../shared/query';
import { displayValues, keyFields, matchingProps, pageTexts, resultFields, titleRank, writtenDate } from '../shared/pagesearch';
import { runTool } from '../shared/tools';

function setup() {
  const members: Member[] = [
    { id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' },
    { id: 'u2', name: 'Grace Hopper', handle: 'grace', role: 'member' },
  ];
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  const people = ws.createCollection({ name: 'People', fields: [{ id: 'role', label: 'Role', type: 'text' }] });
  const projects = ws.createCollection({ name: 'Projects', fields: [{ id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'ip', label: 'In progress' }] }] });
  const tickets = ws.createCollection({
    name: 'Tickets',
    fields: [
      { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'blocked', label: 'Blocked' }, { id: 'done', label: 'Done' }] },
      { id: 'priority', label: 'Priority', type: 'choice', choices: [{ id: 'p0', label: 'P0' }, { id: 'p2', label: 'P2' }] },
      { id: 'assignee', label: 'Assignee', type: 'record', filterCollection: people.id },
      { id: 'project', label: 'Project', type: 'record', many: true },
      { id: 'customer', label: 'Customer', type: 'text' },
      { id: 'owner', label: 'Owner', type: 'user' },
      { id: 'due', label: 'Due date', type: 'datetime' },
      { id: 'estimate', label: 'Estimate', type: 'number' },
      { id: 'labels', label: 'Labels', type: 'tag', many: true },
      { id: 'escalated', label: 'Escalated', type: 'checkbox' },
    ],
    views: [
      { id: 'b', label: 'Board', type: 'board', groupFieldId: 'status', fieldIds: ['priority', 'assignee', 'escalated'] },
      { id: 't', label: 'Table', type: 'table', fieldIds: ['status', 'customer', 'due'] },
    ],
  });
  const now = vi.spyOn(Date, 'now');
  let clock = 1000;
  const page = (collectionId: string, title: string, props: Record<string, unknown> = {}) => {
    now.mockReturnValue((clock += 1000));
    return ws.createPage({ collectionId, title, props });
  };
  const marcus = page(people.id, 'Marcus Chen', { Role: 'Engineering Manager' });
  const pricing = page(projects.id, 'Pricing v2', { Status: 'In progress' });
  const t1 = page(tickets.id, 'TK-1 Login fails', { Status: 'Blocked', Priority: 'P0', Assignee: 'Marcus Chen', Project: ['Pricing v2'], Customer: 'Halcyon Health', Owner: 'grace', 'Due date': '2026-11-12', Estimate: 8, Labels: ['billing', 'export'], Escalated: true });
  const t2 = page(tickets.id, 'TK-2 Pricing page is slow', { Status: 'Done', Priority: 'P2', Customer: 'Halcyon Health', 'Due date': '2026-12-01T14:30' });
  const t3 = page(tickets.id, 'TK-3 Export drops rows', { Status: 'Done', Priority: 'P0', Customer: 'Northwind' });
  now.mockReturnValue((clock += 1000));
  const line = ws.createBlock({ pageId: pricing.id }, { text: 'Halcyon Health asked about pricing' });
  now.mockRestore();
  const search = (q: string) => ws.query(q, { mode: 'search' });
  const titles = (q: string) => search(q).pages.map((p) => p.title);
  return { ws, store, members, people, projects, tickets, marcus, pricing, t1, t2, t3, line, search, titles };
}

describe('searching pages by their properties', () => {
  it('finds a page by what each kind of property says', () => {
    const { titles } = setup();
    expect(titles('Engineering Manager')).toEqual(['Marcus Chen']); // text
    expect(titles('blocked')).toEqual(['TK-1 Login fails']); // choice label
    expect(titles('northwind')).toEqual(['TK-3 Export drops rows']);
    expect(titles('marcus')).toEqual(['Marcus Chen', 'TK-1 Login fails']); // linked page's title
    expect(titles('hopper')).toEqual(['TK-1 Login fails']); // person's name
    expect(titles('billing')).toEqual(['TK-1 Login fails']); // tag
    expect(titles('#billing')).toEqual(['TK-1 Login fails']);
    expect(titles('#bill')).toEqual([]); // a #tag is the whole tag
    expect(titles('"nov 12"')).toEqual(['TK-1 Login fails']); // a date as written
    expect(titles('2026-11-12')).toEqual(['TK-1 Login fails']); // and as stored
    expect(titles('14:30')).toEqual(['TK-2 Pricing page is slow']);
    expect(titles('escalated')).toEqual([]); // a checkbox has nothing to read
  });

  it('needs every word, found anywhere across the title and the properties', () => {
    const { titles } = setup();
    expect(titles('halcyon p0')).toEqual(['TK-1 Login fails']);
    expect(titles('halcyon slow')).toEqual(['TK-2 Pricing page is slow']);
    expect(titles('halcyon northwind')).toEqual([]);
    expect(titles('northwind OR blocked').sort()).toEqual(['TK-1 Login fails', 'TK-3 Export drops rows']);
    expect(titles('halcyon NOT p0')).toEqual(['TK-2 Pricing page is slow']);
    // a phrase is found within one value, not across two
    expect(titles('"halcyon health"').length).toBe(2);
    expect(titles('"health p0"')).toEqual([]);
    expect(titles('"blocked p0"')).toEqual([]);
  });

  it('returns the lines as before, and counts both', () => {
    const { search, line } = setup();
    const r = search('halcyon');
    expect(r.blocks.map((b) => b.id)).toEqual([line.id]);
    expect(r.pages.length).toBe(2);
    expect(r.pageTotal).toBe(2);
    expect(r.total).toBe(3);
  });

  it('counts every matching page before the limit cuts the list', () => {
    const { ws } = setup();
    const r = ws.query('halcyon', { mode: 'search', limit: 1 });
    expect(r.pages.length).toBe(1);
    expect(r.pageTotal).toBe(2);
    expect(r.total).toBe(3);
  });

  it('leaves queries with a filter, and every other caller, as they were', () => {
    const { ws, search } = setup();
    // not asked for: live queries, Related, Tasks and plugins get lines only
    expect(ws.query('halcyon').pages).toEqual([]);
    expect(ws.query('halcyon').total).toBe(1);
    expect(ws.query('halcyon', { mode: 'lines' }).pages).toEqual([]);
    // a filter keeps its exact meaning: lines of Tickets pages, of which none says halcyon
    expect(search('@Tickets halcyon').pages).toEqual([]);
    expect(search('@Tickets halcyon').total).toBe(0);
    expect(search('@todo').pages).toEqual([]);
    // nothing but a negation would match nearly every page
    expect(search('NOT halcyon').pages).toEqual([]);
    expect(search('@blargh').error).toMatch(/Unknown filter @blargh/);
    expect(search('@blargh').pageTotal).toBe(0);
  });

  it('ranks title matches first, then matches in properties, then the newest', () => {
    const { titles, ws, projects } = setup();
    // "Pricing v2" starts with the word; the ticket only contains it; TK-1 has it in a property (its Project)
    expect(titles('pricing')).toEqual(['Pricing v2', 'TK-2 Pricing page is slow', 'TK-1 Login fails']);
    const exact = ws.createPage({ collectionId: projects.id, title: 'Pricing' });
    expect(titles('pricing')[0]).toBe(exact.title);
    // among property matches, the most recently changed first
    expect(titles('halcyon')).toEqual(['TK-2 Pricing page is slow', 'TK-1 Login fails']);
    expect(titles('"halcyon health" OR northwind')).toEqual(['TK-3 Export drops rows', 'TK-2 Pricing page is slow', 'TK-1 Login fails']);
  });

  it('titleRank orders exact, starting, containing, partial and no title match', () => {
    const { pricing, t2, t1 } = setup();
    expect(titleRank(pricing, ['pricing', 'v2'])).toBe(4);
    expect(titleRank(pricing, ['pricing'])).toBe(3);
    expect(titleRank(t2, ['pricing'])).toBe(2);
    expect(titleRank(t2, ['pricing', 'halcyon'])).toBe(1);
    expect(titleRank(t1, ['pricing'])).toBe(0);
    expect(titleRank(t1, [])).toBe(0);
  });

  it('words in a @page query and in a view filter match the same text', () => {
    const { ws, store, members, tickets } = setup();
    expect(ws.query('blocked @page').pages.map((p) => p.title)).toEqual(['TK-1 Login fails']);
    expect(ws.query('halcyon p0 @page').pages.map((p) => p.title)).toEqual(['TK-1 Login fails']);
    expect(ws.query('#export @page').pages.map((p) => p.title)).toEqual(['TK-1 Login fails']);
    expect(ws.query('@Tickets.Status=Done northwind @page').pages.map((p) => p.title)).toEqual(['TK-3 Export drops rows']);
    const all = store.pagesIn(tickets.id);
    expect(filterPages('marcus', all, { store, members }).pages.map((p) => p.title)).toEqual(['TK-1 Login fails']);
    expect(filterPages('NOT done', all, { store, members }).pages.map((p) => p.title)).toEqual(['TK-1 Login fails']);
  });

  it('follows renames: the text is rebuilt when the store changes', () => {
    const { ws, titles, tickets, marcus, members } = setup();
    expect(titles('blocked')).toEqual(['TK-1 Login fails']);
    const status = ws.store.collection(tickets.id)!.fields.find((f) => f.id === 'status')!;
    ws.updateField(tickets.id, 'status', { choices: status.choices!.map((c) => (c.id === 'blocked' ? { ...c, label: 'Stuck' } : c)) });
    expect(titles('blocked')).toEqual([]);
    expect(titles('stuck')).toEqual(['TK-1 Login fails']);
    // a linked page's new title
    ws.renamePage(marcus.id, 'Marcus Aurelius');
    expect(titles('chen')).toEqual([]);
    expect(titles('aurelius')).toEqual(['Marcus Aurelius', 'TK-1 Login fails']);
    // a person's new name, which is not in the store
    members[1].name = 'Grace Murray';
    expect(titles('hopper')).toEqual([]);
    expect(titles('murray')).toEqual(['TK-1 Login fails']);
    // a new value
    ws.setProp(marcus.id, 'Role', 'Director');
    expect(titles('"engineering manager"')).toEqual([]);
    expect(titles('director')).toEqual(['Marcus Aurelius']);
  });

  it('builds a page’s text once while nothing changes', () => {
    const { store, members, t1 } = setup();
    const collection = vi.spyOn(store, 'collection');
    const text = pageTexts(store, members)(t1);
    const calls = collection.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    expect(pageTexts(store, members)(t1)).toBe(text);
    expect(collection.mock.calls.length).toBe(calls);
    expect(text).toContain('halcyon health');
    expect(text).toContain('nov 12, 2026');
    expect(text.startsWith('tk-1 login fails')).toBe(true);
  });

  it('the search tool returns the pages too', async () => {
    const { ws } = setup();
    const r = (await runTool(ws, 'search', { query: 'halcyon p0' })) as { total: number; pages: { title: string; properties: Record<string, unknown> }[]; lines: unknown[] };
    expect(r.total).toBe(1);
    expect(r.pages.map((p) => p.title)).toEqual(['TK-1 Login fails']);
    expect(r.pages[0].properties.Customer).toBe('Halcyon Health');
    expect(r.lines).toEqual([]);
  });
});

describe('why a page matched', () => {
  const why = (s: ReturnType<typeof setup>, title: string, q: string) =>
    matchingProps(s.store.pageByTitle(title)!, searchTerms(q), s.store, s.members).map((m) => `${m.field.label}: ${m.values.join(', ')}`);

  it('names the properties the words were found in, as displayed', () => {
    const s = setup();
    expect(why(s, 'Marcus Chen', 'Engineering Manager')).toEqual(['Role: Engineering Manager']);
    expect(why(s, 'TK-1 Login fails', 'halcyon p0')).toEqual(['Priority: P0', 'Customer: Halcyon Health']);
    expect(why(s, 'TK-1 Login fails', 'marcus')).toEqual(['Assignee: Marcus Chen']);
    expect(why(s, 'TK-1 Login fails', 'grace')).toEqual(['Owner: Grace Hopper']);
    expect(why(s, 'TK-1 Login fails', '2026-11')).toEqual(['Due date: Nov 12, 2026']);
    expect(why(s, 'TK-2 Pricing page is slow', 'dec')).toEqual(['Due date: Dec 1, 2026 14:30']);
    // found in the title only: nothing to explain
    expect(why(s, 'TK-1 Login fails', 'login')).toEqual([]);
    expect(why(s, 'TK-1 Login fails', '@todo')).toEqual([]);
  });

  it('gives only the values that match, of a property with several', () => {
    const s = setup();
    expect(why(s, 'TK-1 Login fails', 'export')).toEqual(['Labels: #export']);
    expect(why(s, 'TK-1 Login fails', '#billing')).toEqual(['Labels: #billing']);
    expect(why(s, 'TK-1 Login fails', 'NOT export billing')).toEqual(['Labels: #billing']);
  });

  it('searchTerms gives the positive words, phrases and tags', () => {
    expect(searchTerms('halcyon "release notes" #billing NOT done @todo (a OR b)')).toEqual(['halcyon', 'release notes', '#billing', 'a', 'b']);
    expect(searchTerms('')).toEqual([]);
  });
});

describe('the properties a result shows', () => {
  it('writes dates out with their year', () => {
    expect(writtenDate('2026-11-12')).toBe('Nov 12, 2026');
    expect(writtenDate('2026-01-05T09:00')).toBe('Jan 5, 2026 09:00');
    expect(writtenDate('soon')).toBe('soon');
  });

  it('reads each value as a person does', () => {
    const { store, members, tickets, t1 } = setup();
    const c = store.collection(tickets.id)!;
    const shown = (id: string) => displayValues(c.fields.find((f) => f.id === id)!, t1.props[id], store, members);
    expect(shown('status')).toEqual(['Blocked']);
    expect(shown('assignee')).toEqual(['Marcus Chen']);
    expect(shown('owner')).toEqual(['Grace Hopper']);
    expect(shown('labels')).toEqual(['#billing', '#export']);
    expect(shown('estimate')).toEqual(['8']);
    expect(shown('escalated')).toEqual([]);
    // a linked page that was deleted has nothing to show
    expect(displayValues(c.fields.find((f) => f.id === 'assignee')!, ['gone'], store, members)).toEqual([]);
  });

  it('key properties: a board’s column and card properties, then a table’s columns', () => {
    const { store, tickets, people } = setup();
    // the checkbox on the board's cards is left out: a tick says nothing in a line of text
    expect(keyFields(store.collection(tickets.id)).map((f) => f.label)).toEqual(['Status', 'Priority', 'Assignee', 'Customer', 'Due date']);
    // a table with no chosen columns shows every property
    expect(keyFields(store.collection(people.id)).map((f) => f.label)).toEqual(['Role']);
    expect(keyFields(undefined)).toEqual([]);
  });

  it('shows the properties a query filters on first, skips empty ones and the reason for the match', () => {
    const { store, tickets, t1, t3 } = setup();
    const c = store.collection(tickets.id)!;
    const labels = (fs: { label: string }[]) => fs.map((f) => f.label);
    expect(labels(resultFields(t1, c, [], [], 4))).toEqual(['Status', 'Priority', 'Assignee', 'Customer']);
    expect(labels(resultFields(t3, c, [], [], 4))).toEqual(['Status', 'Priority', 'Customer']); // no assignee, no date
    const named = filteredFields('@Tickets."Due date" < today @Tickets.Estimate > 3 @Projects.Status=Done @page', c);
    expect(labels(named)).toEqual(['Due date', 'Estimate']);
    expect(labels(resultFields(t1, c, named, [], 4))).toEqual(['Due date', 'Estimate', 'Status', 'Priority']);
    const customer = c.fields.find((f) => f.id === 'customer')!;
    expect(labels(resultFields(t1, c, [], [customer], 3))).toEqual(['Status', 'Priority', 'Assignee']);
    expect(resultFields(t1, c, named, [], 0)).toEqual([]);
    expect(filteredFields('halcyon @page', c)).toEqual([]);
  });
});

describe('search within selected pages', () => {
  it('checks a whole publication window in one read, including old lines, links, plain mentions and properties', async () => {
    const { ws, t1, t2, t3, tickets, pricing } = setup();
    // More pages than the default result limit. One page has more lines than the old flat limit.
    for (let i = 0; i < 45; i++) ws.createPage({ collectionId: tickets.id, title: 'Other ' + i, props: { 'Due date': '2026-12-02' } });
    for (let i = 0; i < 55; i++) ws.createBlock({ pageId: t2.id }, { text: 'See [[Pricing v2]]' });
    ws.createBlock({ pageId: t3.id }, { text: 'Pricing v2 outside this date range' });
    const note = ws.createPage({ collectionId: tickets.id, title: 'A note', props: { 'Due date': '2026-11-16' } });
    const b = ws.createBlock({ pageId: note.id }, { text: 'prefix '.repeat(100) + 'Pricing v2 as plain text' });
    const version = ws.store.version;
    const within_pages = '@Tickets."Due date">=2026-11-01 @sort="Tickets.Due date":desc';
    const result = await runTool(ws, 'search', { query: '"Pricing v2" OR @linkto="' + pricing.id + '"', within_pages }, {}, { readOnly: true });
    expect(result).toMatchObject({
      searchedPages: 48, total: 3,
      pages: [
        { id: t2.id, matchingLines: 55, lines: [{ text: 'See [[Pricing v2]]' }, { text: 'See [[Pricing v2]]' }] },
        { id: note.id, matchingLines: 1, lines: [{ id: b.id, text: expect.stringMatching(/^….*Pricing v2 as plain text$/) }] },
        { id: t1.id, matchedPage: true, properties: { Project: 'Pricing v2', 'Due date': '2026-11-12' }, matchingLines: 0, lines: [] },
      ],
    });
    expect(JSON.stringify(result).length).toBeLessThan(2_000);
    expect(ws.store.version).toBe(version);
  });

  it('paginates matching pages, excludes trash and only includes archived pages on request', async () => {
    const { ws, t1, t2, t3, tickets } = setup();
    const extra = ws.createPage({ collectionId: tickets.id, title: 'Extra', props: { Customer: 'Halcyon' } });
    ws.trashPage(extra.id);
    await runTool(ws, 'archive_page', { page: t3.id });
    const args = { query: 'halcyon', within_pages: '@Tickets @sort=title', limit: 1 };
    expect(await runTool(ws, 'search', args)).toMatchObject({ searchedPages: 2, total: 2, pages: [{ id: t1.id }], nextOffset: 1 });
    const last = await runTool(ws, 'search', { ...args, offset: 1 });
    expect(last).toMatchObject({ total: 2, pages: [{ id: t2.id }] });
    expect(last).not.toHaveProperty('nextOffset');
    expect(await runTool(ws, 'search', { query: 'Northwind', within_pages: '@Tickets @archived' }))
      .toMatchObject({ searchedPages: 1, pages: [{ id: t3.id, archived: true }] });
    expect(await runTool(ws, 'search', { query: 'missing', within_pages: '@Tickets' })).toEqual({ searchedPages: 2, total: 0, pages: [] });
  });

  it('returns complete rows and a continuation even when the output budget cuts the list short', async () => {
    const { ws, tickets } = setup();
    for (let i = 0; i < 20; i++) {
      const p = ws.createPage({ collectionId: tickets.id, title: 'Page ' + i });
      ws.createBlock({ pageId: p.id }, { text: 'subject ' + '"'.repeat(500) });
      ws.createBlock({ pageId: p.id }, { text: 'subject ' + '"'.repeat(500) });
    }
    const args = { query: 'subject', within_pages: '@Tickets', limit: 20 };
    const first = await runTool(ws, 'search', args) as { pages: { id: string }[]; nextOffset: number };
    expect(JSON.stringify(first).length).toBeLessThan(24_000);
    expect(first.nextOffset).toBe(first.pages.length);
    expect(first.nextOffset).toBeGreaterThan(0);
    const rest = await runTool(ws, 'search', { ...args, offset: first.nextOffset }) as typeof first;
    expect(new Set([...first.pages, ...rest.pages].map(p => p.id)).size).toBe(20);
  });

  it('rejects invalid filters and bounds instead of silently widening or skipping the search', async () => {
    const { ws } = setup();
    const args = { query: 'term', within_pages: '@Tickets' };
    for (const bad of [{ limit: 0 }, { limit: 21 }, { offset: -1 }, { offset: 0.5 }, { within_pages: ' ' }, { query: '' }])
      await expect(runTool(ws, 'search', { ...args, ...bad })).rejects.toThrow();
    await expect(runTool(ws, 'search', { ...args, within_pages: '@Tickets.Unknown=Done' })).rejects.toThrow(/Unknown/);
    await expect(runTool(ws, 'search', { query: '@bogus', within_pages: '@Tickets.Estimate>100' })).rejects.toThrow(/Unknown filter/);
    await expect(runTool(ws, 'search', { ...args, query: 'term @sort=modified' })).rejects.toThrow(/within_pages/);
    await expect(runTool(ws, 'search', { query: 'term', offset: 3 })).rejects.toThrow(/within_pages/);
  });
});
