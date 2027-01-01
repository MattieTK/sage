// @vitest-environment happy-dom
// Moving through a presentation, and what starting and ending one does to the address: the parts of
// src/ui/present/state.ts that don't need a screen.
import { describe, it, expect, beforeEach } from 'vitest';
import type { Member } from '../shared/types';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { deckSettingId } from '../shared/slides';

const { app } = await import('../src/client/app');
const { present, presenting, stopPresenting, nextSlide, prevSlide, goToSlide, currentDeck, placeIn, setDeckOptions, watchAddress } = await import('../src/ui/present/state');

const members: Member[] = [{ id: 'local', name: 'Me', handle: 'me', role: 'owner' }];
let pageId = '';
let otherId = '';
const events: [string, { number?: number; step?: number; slide?: { title: string | null } | null }][] = [];
for (const name of ['present.start', 'present.slide', 'present.end']) app.hooks.addEventListener(name, (e) => events.push([name, (e as CustomEvent).detail]));

const at = () => {
  const p = presenting.get()!;
  return `${placeIn(currentDeck()!, p) + 1}:${p.step}`;
};
/** let a queued address change (a navigation's, then the slide's) land */
const settle = () => new Promise((r) => setTimeout(r, 5));

beforeEach(async () => {
  stopPresenting();
  await settle();
  app.workspaceId = 'w1';
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('t1'), { id: 'local', name: 'Me' }, () => {}, () => members);
  app.readOnly.set(false);
  const c = app.ws.createCollection({ name: 'Notes' });
  const page = app.ws.createPage({ collectionId: c.id, title: 'Talk' });
  app.ws.insertMarkdown(page.id, '# One\n- a\n- b\n# Two\n- c\n- d\n- e');
  pageId = page.id;
  otherId = app.ws.createPage({ collectionId: c.id, title: 'Other', markdown: '# Elsewhere\n- x' }).id;
  app.ui.update({ panels: [{ id: 'p1', route: { kind: 'page', pageId }, back: [], fwd: [] }], active: 0, toasts: [] });
  history.replaceState(null, '', '/p/' + pageId);
  events.length = 0;
});

describe('moving through a deck', () => {
  it('goes forward and back, and stays put at either end', () => {
    expect(present(pageId)).toBe(true);
    expect(at()).toBe('1:0');
    prevSlide();
    expect(at()).toBe('1:0');
    nextSlide();
    nextSlide();
    expect(at()).toBe('3:0');
    nextSlide();
    nextSlide();
    expect(at()).toBe('3:0');
    goToSlide(99);
    expect(at()).toBe('3:0');
    goToSlide(-5);
    expect(at()).toBe('1:0');
  });

  it('reveals a slide’s lines one press at a time, and leaves the last slide showing all of them', () => {
    app.ws.setSetting(deckSettingId(pageId), { steps: true });
    present(pageId, { slide: 3 });
    const seen = [at()];
    for (let i = 0; i < 6; i++) (nextSlide(), seen.push(at()));
    // one press too many at the end changes nothing: the lines stay up
    expect(seen).toEqual(['3:0', '3:1', '3:2', '3:3', '3:3', '3:3', '3:3']);
    prevSlide();
    expect(at()).toBe('3:2');
    // skipping reveals goes slide to slide; going back a press at a time shows the slide before complete
    prevSlide(true);
    expect(at()).toBe('2:0');
    nextSlide(true);
    expect(at()).toBe('3:0');
    prevSlide();
    expect(at()).toBe('2:2');
  });

  it('starts at the slide a line is on', () => {
    const d = app.store.blocksOfPage(pageId).find((b) => b.text === 'd')!;
    present(pageId, { at: d.id });
    expect(at()).toBe('3:0');
  });

  it('keeps its place when lines are added above, and moves on when its slide is deleted', () => {
    present(pageId, { slide: 3 });
    app.ws.insertMarkdown(pageId, '# Zero\n- z', { after: null });
    const first = app.store.childrenOf(pageId, null)[0];
    app.ws.createBlock({ pageId, parentId: null, before: first.id } as never, { text: 'New at the top', type: 'heading', level: 1 });
    expect(currentDeck()!.slides[placeIn(currentDeck()!, presenting.get()!)].title).toBe('Two');
    const two = app.store.blocksOfPage(pageId).find((b) => b.text === 'Two')!;
    app.ws.deleteBlock(two.id);
    expect(placeIn(currentDeck()!, presenting.get()!)).toBeLessThan(currentDeck()!.slides.length);
  });

  it('says what happened, with the slide, at the start, on every move and at the end', () => {
    present(pageId);
    nextSlide();
    stopPresenting();
    expect(events.map(([n, d]) => `${n}:${d.number}:${d.slide?.title}`)).toEqual(['present.start:1:Talk', 'present.slide:1:Talk', 'present.slide:2:One', 'present.end:2:One']);
  });

  it('refuses a page that isn’t there, and one with nothing on it', () => {
    expect(present('nope')).toBe(false);
    const empty = app.ws.createPage({ collectionId: app.store.liveCollections()[0].id, title: 'Empty' });
    app.ws.setSetting(deckSettingId(empty.id), { titleSlide: false });
    expect(present(empty.id)).toBe(false);
    expect(presenting.get()).toBeNull();
  });
});

describe('deck options', () => {
  it('are saved with the page, and kept to the presentation for someone who can only read', () => {
    present(pageId);
    setDeckOptions({ theme: 'ink' });
    expect(app.store.setting(deckSettingId(pageId))).toEqual({ theme: 'ink' });
    app.readOnly.set(true);
    setDeckOptions({ steps: true });
    expect(app.store.setting(deckSettingId(pageId))).toEqual({ theme: 'ink' });
    expect(currentDeck()!.options).toMatchObject({ theme: 'ink', steps: true });
  });
});

describe('the address', () => {
  it('names the slide, and loses it when the presentation ends', async () => {
    const before = history.length;
    present(pageId);
    expect(location.pathname + location.hash).toBe(`/p/${pageId}#slide=1`);
    expect(history.length).toBe(before + 1);
    nextSlide();
    expect(location.hash).toBe('#slide=2');
    expect(history.length).toBe(before + 1);
    stopPresenting();
    await settle();
    expect(location.pathname + location.hash).toBe(`/p/${pageId}`);
  });

  it('ends the presentation on Back, without leaving the page', async () => {
    const stop = watchAddress();
    present(pageId);
    nextSlide();
    history.back();
    await settle();
    expect(presenting.get()).toBeNull();
    expect(location.pathname + location.hash).toBe(`/p/${pageId}`);
    stop();
  });

  it('puts the slide on the page being presented, not the one being left', async () => {
    // the app's own entry for a navigation lands a moment after the route changes (here: by hand, as the router does)
    const onRoute = app.ui.subscribe(() => {
      const r = app.activePanel.route;
      if (r.kind === 'page' && location.pathname !== '/p/' + r.pageId) queueMicrotask(() => history.pushState(null, '', '/p/' + r.pageId));
    });
    present(otherId);
    expect(location.pathname).toBe('/p/' + pageId);
    await settle();
    expect(location.pathname + location.hash).toBe(`/p/${otherId}#slide=1`);
    stopPresenting();
    await settle();
    expect(location.pathname + location.hash).toBe(`/p/${otherId}`);
    onRoute();
  });

  it('leaves the address to the navigation when the panel goes somewhere else', async () => {
    present(pageId);
    const before = history.length;
    // what the app does when a link is followed: the route changes, its entry is pushed, the presentation ends
    history.pushState(null, '', '/p/' + otherId);
    stopPresenting({ navigated: true });
    await settle();
    expect(location.pathname + location.hash).toBe('/p/' + otherId);
    expect(history.length).toBe(before + 1);
  });

  it('treats a slide’s entry met again later as just the page', async () => {
    const stop = watchAddress();
    present(pageId);
    history.pushState(null, '', '/p/' + otherId);
    stopPresenting({ navigated: true });
    history.back();
    await settle();
    expect(presenting.get()).toBeNull();
    expect(location.pathname + location.hash).toBe(`/p/${pageId}`);
    stop();
  });
});
