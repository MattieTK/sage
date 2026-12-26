import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace, type RelationGroup } from '../shared/workspace';
import { cardFields, relationFields, hasValue } from '../shared/relations';
import type { Field, View } from '../shared/types';

function mk() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => []);
  return { store, ws };
}

/** People, Projects (People: several) and Tickets (Assignee and Reviewer: one person; Project: one project) */
function crm() {
  const { store, ws } = mk();
  const people = ws.createCollection({ id: 'people', name: 'People', order: 'c' });
  const projects = ws.createCollection({
    id: 'projects',
    name: 'Projects',
    order: 'b',
    fields: [
      { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'active', label: 'Active' }, { id: 'done', label: 'Done' }] },
      { id: 'people', label: 'People', type: 'record', many: true, filterCollection: 'people' },
    ],
  });
  const tickets = ws.createCollection({
    id: 'tickets',
    name: 'Tickets',
    order: 'a',
    fields: [
      { id: 'assignee', label: 'Assignee', type: 'record', filterCollection: 'people' },
      { id: 'project', label: 'Project', type: 'record', filterCollection: 'projects' },
      { id: 'reviewer', label: 'Reviewer', type: 'record', filterCollection: 'people' },
    ],
  });
  const person = (title: string) => ws.createPage({ collectionId: people.id, title, id: title.toLowerCase() });
  const marcus = person('Marcus');
  const priya = person('Priya');
  return { store, ws, people, projects, tickets, marcus, priya };
}

// a group's pages come in no particular order (whoever shows them sorts them), so they're compared by title
const shape = (gs: RelationGroup[]) => gs.map((g) => `${g.collection.name} · ${g.field.label}: ${g.pages.map((p) => p.title).sort().join(', ')}`);

describe('relatedByProperty', () => {
  it('groups the pages linking here by collection and property', () => {
    const { ws, marcus, priya } = crm();
    ws.createPage({ collectionId: 'projects', title: 'Launch', props: { people: [marcus.id, priya.id] } });
    ws.createPage({ collectionId: 'projects', title: 'Pilot', props: { people: [priya.id] } });
    ws.createPage({ collectionId: 'tickets', title: 'T1', props: { assignee: marcus.id } });
    ws.createPage({ collectionId: 'tickets', title: 'T2', props: { assignee: priya.id, reviewer: marcus.id } });
    ws.createPage({ collectionId: 'tickets', title: 'T3', props: { assignee: marcus.id, reviewer: marcus.id } });
    // collections in their own order (Tickets is first), properties in the collection's order;
    // a page linking through two properties is in both groups
    expect(shape(ws.relatedByProperty(marcus.id))).toEqual(['Tickets · Assignee: T1, T3', 'Tickets · Reviewer: T2, T3', 'Projects · People: Launch']);
    expect(shape(ws.relatedByProperty(priya.id))).toEqual(['Tickets · Assignee: T2', 'Projects · People: Launch, Pilot']);
    // relatedPages still lists each linking page once
    expect(ws.relatedPages(marcus.id).map((p) => p.title).sort()).toEqual(['Launch', 'T1', 'T2', 'T3']);
  });

  it('finds one page among many values, and many pages linking through one property', () => {
    const { ws, marcus } = crm();
    const others = Array.from({ length: 40 }, (_, i) => ws.createPage({ collectionId: 'people', title: 'Person ' + i }).id);
    ws.createPage({ collectionId: 'projects', title: 'Crowded', props: { people: [...others, marcus.id] } });
    const launch = ws.createPage({ collectionId: 'projects', title: 'Launch' });
    for (let i = 0; i < 30; i++) ws.createPage({ collectionId: 'tickets', title: 'T' + i, props: { project: launch.id } });
    expect(shape(ws.relatedByProperty(marcus.id))).toEqual(['Projects · People: Crowded']);
    const [g, ...rest] = ws.relatedByProperty(launch.id);
    expect(rest).toEqual([]);
    expect(`${g.collection.name} · ${g.field.label}`).toBe('Tickets · Project');
    expect(g.pages).toHaveLength(30);
  });

  it('leaves out trashed pages and trashed collections, and brings them back when restored', () => {
    const { ws, marcus } = crm();
    const launch = ws.createPage({ collectionId: 'projects', title: 'Launch', props: { people: [marcus.id] } });
    ws.createPage({ collectionId: 'projects', title: 'Pilot', props: { people: [marcus.id] } });
    ws.createPage({ collectionId: 'tickets', title: 'T1', props: { assignee: marcus.id } });
    ws.trashPage(launch.id);
    expect(shape(ws.relatedByProperty(marcus.id))).toEqual(['Tickets · Assignee: T1', 'Projects · People: Pilot']);
    ws.trashCollection('tickets');
    expect(shape(ws.relatedByProperty(marcus.id))).toEqual(['Projects · People: Pilot']);
    ws.restoreCollection('tickets');
    ws.restorePage(launch.id);
    expect(shape(ws.relatedByProperty(marcus.id))).toEqual(['Tickets · Assignee: T1', 'Projects · People: Launch, Pilot']);
  });

  it('ignores values that are not a page-link property of the collection the page is in', () => {
    const { ws, store, marcus } = crm();
    const t = ws.createPage({ collectionId: 'tickets', title: 'T1', props: { assignee: marcus.id } });
    // moved to a collection without that property: the value is carried over under the property's label
    ws.movePageToCollection(t.id, 'people');
    expect(store.page(t.id)!.props).toEqual({ Assignee: marcus.id });
    expect(ws.relatedByProperty(marcus.id)).toEqual([]);
    // a raw key that happens to hold the id, and a text property holding it, don't count either
    ws.createPage({ collectionId: 'projects', title: 'Launch', props: { assignee: marcus.id, status: marcus.id } });
    expect(ws.relatedByProperty(marcus.id)).toEqual([]);
    // a property deleted from its collection stops linking; the value stays on the page, carried over
    const t2 = ws.createPage({ collectionId: 'tickets', title: 'T2', props: { assignee: marcus.id } });
    expect(shape(ws.relatedByProperty(marcus.id))).toEqual(['Tickets · Assignee: T2']);
    ws.removeField('tickets', 'assignee');
    expect(store.page(t2.id)!.props.assignee).toBe(marcus.id);
    expect(ws.relatedByProperty(marcus.id)).toEqual([]);
  });

  it('gives nothing for a page nothing links to', () => {
    const { ws, marcus } = crm();
    ws.createPage({ collectionId: 'tickets', title: 'T1' });
    expect(ws.relatedByProperty(marcus.id)).toEqual([]);
    expect(ws.relatedByProperty('nope')).toEqual([]);
  });
});

describe('setRelation', () => {
  it('appends to a property that holds several pages, and removes only that page', () => {
    const { ws, store, marcus, priya } = crm();
    const launch = ws.createPage({ collectionId: 'projects', title: 'Launch', props: { people: [priya.id] } });
    ws.setRelation(launch.id, 'people', marcus.id, true);
    expect(store.page(launch.id)!.props.people).toEqual([priya.id, marcus.id]);
    ws.setRelation(launch.id, 'people', marcus.id, true); // already there: nothing written, nothing to undo
    expect(store.page(launch.id)!.props.people).toEqual([priya.id, marcus.id]);
    ws.setRelation(launch.id, 'people', priya.id, false);
    expect(store.page(launch.id)!.props.people).toEqual([marcus.id]);
    ws.setRelation(launch.id, 'people', marcus.id, false);
    expect('people' in store.page(launch.id)!.props).toBe(false);
  });

  it('replaces the value of a single-value property, and clears it only if it pointed at the page', () => {
    const { ws, store, marcus, priya } = crm();
    const t = ws.createPage({ collectionId: 'tickets', title: 'T1', props: { assignee: priya.id } });
    ws.setRelation(t.id, 'assignee', marcus.id, true);
    expect(store.page(t.id)!.props.assignee).toBe(marcus.id);
    ws.setRelation(t.id, 'assignee', priya.id, false);
    expect(store.page(t.id)!.props.assignee).toBe(marcus.id);
    ws.setRelation(t.id, 'assignee', marcus.id, false);
    expect('assignee' in store.page(t.id)!.props).toBe(false);
  });

  it('is one undo step each way', () => {
    const { ws, store, marcus, priya } = crm();
    const launch = ws.createPage({ collectionId: 'projects', title: 'Launch', props: { people: [priya.id] } });
    const t = ws.createPage({ collectionId: 'tickets', title: 'T1', props: { assignee: priya.id } });
    ws.setRelation(launch.id, 'people', marcus.id, true);
    ws.setRelation(t.id, 'assignee', marcus.id, true);
    ws.undo();
    expect(store.page(t.id)!.props.assignee).toBe(priya.id);
    expect(store.page(launch.id)!.props.people).toEqual([priya.id, marcus.id]);
    ws.undo();
    expect(store.page(launch.id)!.props.people).toEqual([priya.id]);
    ws.redo();
    expect(shape(ws.relatedByProperty(marcus.id))).toEqual(['Projects · People: Launch']);
    ws.setRelation(launch.id, 'people', marcus.id, false);
    expect(ws.relatedByProperty(marcus.id)).toEqual([]);
    ws.undo();
    expect(shape(ws.relatedByProperty(marcus.id))).toEqual(['Projects · People: Launch']);
  });

  it('keeps the other linked pages as they are, even one that has been trashed', () => {
    const { ws, store, marcus, priya } = crm();
    const launch = ws.createPage({ collectionId: 'projects', title: 'Launch', props: { people: [priya.id] } });
    ws.trashPage(priya.id);
    const before = store.livePages().length;
    ws.setRelation(launch.id, 'people', marcus.id, true);
    expect(store.page(launch.id)!.props.people).toEqual([priya.id, marcus.id]);
    expect(store.livePages().length).toBe(before); // no page was made for the trashed person's id
  });

  it('refuses anything that is not a page-link property, a missing target, and read-only members', () => {
    const { ws, marcus } = crm();
    const launch = ws.createPage({ collectionId: 'projects', title: 'Launch' });
    expect(() => ws.setRelation(launch.id, 'status', marcus.id, true)).toThrow();
    expect(() => ws.setRelation(launch.id, 'nope', marcus.id, true)).toThrow();
    expect(() => ws.setRelation(launch.id, 'people', 'nope', true)).toThrow();
    ws.readOnly = true;
    expect(() => ws.setRelation(launch.id, 'people', marcus.id, true)).toThrow(/read-only/);
  });
});

describe('the properties shown on a relation’s rows', () => {
  const fields: Field[] = [
    { id: 'status', label: 'Status', type: 'choice' },
    { id: 'priority', label: 'Priority', type: 'choice' },
    { id: 'assignee', label: 'Assignee', type: 'record' },
    { id: 'project', label: 'Project', type: 'record' },
    { id: 'due', label: 'Due', type: 'datetime' },
    { id: 'score', label: 'Score', type: 'formula' },
    { id: 'cover', label: 'Cover', type: 'image' },
    { id: 'labels', label: 'Labels', type: 'tag', many: true },
    { id: 'escalated', label: 'Escalated', type: 'checkbox' },
  ];
  const coll = (views: View[]) => {
    const { ws } = mk();
    return ws.createCollection({ name: 'Tickets', fields, views });
  };
  const board: View = { id: 'b', label: 'Board', type: 'board', groupFieldId: 'status', fieldIds: ['priority', 'assignee', 'due', 'score', 'labels', 'escalated'] };
  const table: View = { id: 't', label: 'Table', type: 'table', fieldIds: ['due', 'cover', 'priority', 'status'] };
  const ids = (fs: Field[]) => fs.map((f) => f.id);

  it('takes what the first board groups by, then its card properties', () => {
    expect(ids(cardFields(coll([table, board, { ...board, id: 'b2', groupFieldId: 'priority', fieldIds: ['status'] }])))).toEqual(['status', 'priority', 'assignee', 'due', 'labels', 'escalated']);
    // a property that is both the grouping and a card property shows once; one deleted since is skipped
    expect(ids(cardFields(coll([{ ...board, fieldIds: ['status', 'gone', 'due'] }])))).toEqual(['status', 'due']);
    expect(ids(cardFields(coll([{ id: 'b', label: 'Board', type: 'board' }])))).toEqual([]);
  });

  it('falls back to the first table’s first three columns, and to nothing', () => {
    expect(ids(cardFields(coll([{ id: 'l', label: 'List', type: 'list' }, table])))).toEqual(['due', 'priority']);
    expect(ids(cardFields(coll([{ id: 't', label: 'Table', type: 'table' }])))).toEqual(['status', 'priority', 'assignee']);
    expect(ids(cardFields(coll([{ id: 'l', label: 'List', type: 'list', fieldIds: ['status'] }])))).toEqual([]);
  });

  it('skips the linking property and properties no page has filled in, and stops at four', () => {
    const { ws } = mk();
    const c = ws.createCollection({ name: 'Tickets', fields, views: [board] });
    const a = ws.createPage({ collectionId: c.id, title: 'A', props: { status: 'open', assignee: 'x', labels: [], escalated: false } });
    const b = ws.createPage({ collectionId: c.id, title: 'B', props: { assignee: 'x', due: '2026-11-19' } });
    expect(ids(relationFields(c, 'assignee', [a, b]))).toEqual(['status', 'due']);
    expect(ids(relationFields(c, 'project', [a, b]))).toEqual(['status', 'assignee', 'due']);
    expect(ids(relationFields(c, 'project', [a]))).toEqual(['status', 'assignee']);
    const full = ws.createPage({ collectionId: c.id, title: 'C', props: { status: 'open', priority: 'high', assignee: 'x', due: '2026-11-19', labels: ['bug'], escalated: true } });
    expect(ids(relationFields(c, 'project', [a, full]))).toEqual(['status', 'priority', 'assignee', 'due']);
    expect(ids(relationFields(c, 'project', [a, full], 2))).toEqual(['status', 'priority']);
    expect(relationFields(c, 'project', [])).toEqual([]);
  });

  it('counts an unticked checkbox, an empty list and empty text as nothing to show', () => {
    const f = fields[0];
    expect([undefined, null, '', false, [], ['']].map((v) => hasValue(f, v))).toEqual([false, false, false, false, false, false]);
    expect([0, 'x', true, ['a'], ['', 'a']].map((v) => hasValue(f, v))).toEqual([true, true, true, true, true]);
  });
});
