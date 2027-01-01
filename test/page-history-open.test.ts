// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { todayIso } from '../shared/dates';
import { app, type Route } from '../src/client/app';
import { openHistory } from '../src/ui/PageHistory';

let pageId: string;
let otherId: string;

beforeEach(() => {
  app.store = new Store();
  app.workspaceId = 'history-open-test';
  localStorage.clear();
  app.ws = new Workspace(app.store, new HLC('test'), app.me, () => {});
  const collectionId = app.ws.createCollection({ name: 'Notes' }).id;
  pageId = app.ws.createPage({ collectionId, title: 'Pricing v2' }).id;
  otherId = app.ws.createPage({ collectionId, title: 'Website launch' }).id;
  app.unsavedPanels.clear();
  app.ui.update({ history: null });
});

const show = (route: Route) => app.ui.update({ panels: [{ id: 'p1', route, back: [], fwd: [] }], active: 0, editing: null, selection: null });
const route = () => app.ui.get().panels[0].route;

it('opens a journal day’s history in place, without leaving the journal', () => {
  const day = app.ws.journal(todayIso(), app.me.id);
  show({ kind: 'journal', date: todayIso() });
  openHistory(day.id);
  expect(route()).toEqual({ kind: 'journal', date: todayIso() });
  expect(app.ui.get().history).toEqual({ panelId: 'p1', pageId: day.id });
});

it('opens the page, unzoomed, when the panel shows something else', () => {
  show({ kind: 'page', pageId, focus: 'some-line' });
  openHistory(pageId);
  expect(route()).toEqual({ kind: 'page', pageId, focus: null });
  show({ kind: 'page', pageId: otherId });
  openHistory(pageId);
  expect(route()).toEqual({ kind: 'page', pageId, focus: null });
  expect(app.ui.get().history).toEqual({ panelId: 'p1', pageId });
});

it('leaves no history behind when the panel can’t be left', () => {
  show({ kind: 'page', pageId: otherId });
  app.unsavedPanels.add('p1');
  // happy-dom has no window.confirm: answer "keep editing"
  vi.stubGlobal('confirm', () => false);
  try {
    openHistory(pageId);
    expect(route()).toEqual({ kind: 'page', pageId: otherId });
    expect(app.ui.get().history).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    app.unsavedPanels.clear();
  }
});
