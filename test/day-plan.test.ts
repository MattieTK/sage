// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addDays, iso, today, todayIso } from '../shared/dates';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { runTool } from '../shared/tools';
import { Workspace } from '../shared/workspace';
import type { TaskStatus } from '../shared/types';
import { app } from '../src/client/app';
import { changePlan, journalReferences } from '../src/ui/dayPlan';
import { JournalStream } from '../src/ui/PageView';
import { TasksView } from '../src/ui/TasksView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let panel: HTMLDivElement;
let root: Root;
let ws: Workspace;
let pageId: string;
const day = (n = 0) => iso(addDays(today(), n));
const task = (text: string, status: TaskStatus = 'todo') => ws.createBlock({ pageId }, { type: 'task', status, text }).id;
const journal = (date = todayIso()) => act(async () => root.render(createElement(JournalStream, { date, panelId: 'test' })));
const tasks = () => act(async () => root.render(createElement(TasksView, { panelId: 'test' })));
const rows = () => [...panel.querySelectorAll('.task-item')].map(el => el.textContent);
const checks = () => [...panel.querySelectorAll('[role=checkbox]')].map(el => el.getAttribute('aria-label'));

beforeEach(() => {
  app.store = new Store();
  ws = app.ws = new Workspace(app.store, new HLC('test'), app.me, () => {}, () => [app.me]);
  ws.createCollection({ id: 'notes', name: 'Notes' });
  pageId = ws.createPage({ title: 'Studio', collectionId: 'notes' }).id;
  panel = document.body.appendChild(document.createElement('div'));
  root = createRoot(panel);
});

afterEach(async () => {
  await act(async () => root.unmount());
  panel.remove();
  vi.useRealTimers();
});

it('matches the personal day in Tasks, its count, Journal and get_journal, without narrowing saved searches', async () => {
  const ids = ['Yesterday only', 'Today only', 'Tomorrow only'].map(text => task(text));
  ids.forEach((id, i) => ws.schedule(id, day(i - 1)));
  ws.schedule(task('Someone else'), day(), 'other');
  expect(ws.query('@scheduled=@me @todo').total).toBe(3);
  await tasks();
  expect(rows()).toEqual([expect.stringContaining('Today only')]);
  expect(panel.querySelector('.page-sub')?.textContent).toContain('1 for today');
  expect(panel.querySelector('.task-group-head')?.textContent).toContain('Planned today');
  for (const i of [-1, 0, 1]) {
    const date = day(i);
    await journal(date);
    expect(checks()).toEqual([ws.store.block(ids[i + 1])!.text]);
    expect(panel.querySelector('.ref-page')).toBeNull();
    expect(await runTool(ws, 'get_journal', { date })).toMatchObject({ scheduledTasks: [{ id: ids[i + 1] }] });
  }
});

it('counts deadlines and undated alerts independently, removes moved rows and regroups tasks still due', async () => {
  const due = task('Due @' + day());
  const future = task('Later @' + day(2));
  task('Late @' + day(-1));
  task('Important', 'important');
  task('Alert', 'alert');
  task('Not yet @' + day(1), 'important');
  for (const id of [due, future, task('Closed', 'done'), task('Gone', 'canceled')]) ws.schedule(id);
  await tasks();
  expect(rows()).toHaveLength(5);
  expect(panel.querySelector('.page-sub')?.textContent).toContain('5 for today');
  await act(async () => { changePlan(ws, future, day(), true); changePlan(ws, due, day(), false); });
  expect(rows()).toHaveLength(4);
  expect(panel.querySelector('.page-sub')?.textContent).toContain('4 for today');
  expect(panel.querySelector('.task-group-head')?.textContent).toContain('Due today');
  expect(panel.textContent).not.toContain('Later');
});

it('moves just one membership across New Year with one undo, including creation of tomorrow', () => {
  const date = '2026-12-31';
  const id = task('Proofs @2027-01-05');
  ws.schedule(id, date, 'other');
  ws.schedule(id, '2026-12-30');
  ws.schedule(id, date);
  const before = ws.store.block(id)!;
  expect(changePlan(ws, id, date, true)).toBe(true);
  const tomorrow = ws.store.journalPage('2027-01-01', app.me.id)!;
  expect(ws.store.block(id)).toMatchObject({ text: before.text, pageId, scheduled: [...before.scheduled!.slice(0, 2), tomorrow.id] });
  expect(changePlan(ws, id, date, true)).toBe(false);
  ws.undo();
  expect(ws.store.block(id)?.scheduled).toEqual(before.scheduled);
  expect(ws.store.page(tomorrow.id)).toBeUndefined();
});

it('shows one checkable plan, preserves explicit links, and leaves a custom Upcoming query alone', async () => {
  const id = task('Proofs @' + day());
  const note = ws.createBlock({ pageId }, { text: 'Meeting @' + day() });
  const page = ws.journal();
  await journal();
  expect(panel.querySelector('.related-body')?.textContent).toContain('Proofs');
  await act(async () => ws.schedule(id));
  expect(panel.querySelectorAll('.related-box')).toHaveLength(1);
  expect(journalReferences(ws, page).map(b => b.id)).toEqual([note.id]);
  await act(async () => panel.querySelector<HTMLButtonElement>('[role=checkbox]')!.click());
  expect(ws.store.block(id)?.status).toBe('done');
  expect(panel.querySelector('[role=checkbox]')?.getAttribute('aria-checked')).toBe('true');
  await act(async () => {
    ws.updateBlock(id, { text: 'Proofs [[' + day() + ']]' });
    ws.updateCollection(page.collectionId, { related: '@scheduled=$journalpage' });
  });
  expect(journalReferences(ws, page).map(b => b.id)).toContain(id);
  expect(panel.querySelectorAll('.related-box')).toHaveLength(2);
});

it('browses unwritten days without creating pages and refreshes Today at local midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
  task('Deadline @' + day());
  for (const i of [-1, 1, 0]) await journal(day(i));
  expect(ws.store.journalCollection()).toBeUndefined();
  expect(panel.querySelector('.related-body')?.textContent).toContain('Deadline');
  await act(async () => ws.schedule(task('Fresh start'), day(1)));
  await tasks();
  expect(rows()).toHaveLength(1);
  await act(async () => { vi.advanceTimersByTime(2000); });
  expect(rows()).toHaveLength(2);
  expect(panel.querySelector('.page-sub')?.textContent).toContain('2 for today');
});

it('uses an imported journal id and keeps an existing tomorrow plan without adding a duplicate', async () => {
  const collectionId = ws.ensureJournalCollection().id;
  ws.createPage({ id: 'imported-day', title: day(), collectionId, journalDate: day(), journalUser: app.me.id });
  const id = task('Pack camera');
  ws.schedule(id);
  ws.schedule(id, day(1));
  await tasks();
  expect(rows()).toHaveLength(1);
  await act(async () => { changePlan(ws, id, day(), true); });
  expect(rows()).toHaveLength(0);
  expect(ws.store.block(id)?.scheduled).toEqual([ws.journal(day(1)).id]);
  await act(async () => { ws.undo(); });
  expect(rows()).toHaveLength(1);
});

it('keeps long plans compact, with source access but no writes for readers', async () => {
  for (let i = 0; i < 7; i++) ws.schedule(task('Item ' + i));
  app.readOnly.set(true);
  try {
    await journal();
    expect(checks()).toHaveLength(5);
    await act(async () => panel.querySelector<HTMLButtonElement>('.task-more-btn')!.click());
    expect(checks()).toHaveLength(7);
    expect(panel.querySelectorAll('.plan-check:disabled')).toHaveLength(7);
    expect(panel.querySelectorAll('.plan-source')).toHaveLength(7);
    expect(panel.querySelector('[aria-label="Planned for today"]')).toBeNull();
  } finally {
    await act(async () => app.readOnly.set(false));
  }
});
