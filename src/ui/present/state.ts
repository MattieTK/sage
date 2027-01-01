// What's being presented, and moving through it. A deck is derived from the page every time the page (or a
// plugin that shapes decks) changes, so an edit made on another device or by an agent shows on the slide
// that's up. The place in the deck is kept as a slide's id, which is a line of the page, so lines added above
// it don't move the audience to another slide.
import { buildDeck, deckOptions, deckSettingId, slideOfBlock, type Deck, type DeckOptions, type Slide } from '../../../shared/slides';
import { app } from '../../client/app';
import { Observable } from '../../client/observable';
import { track } from '../../client/analytics';
import { shownOutline } from '../PageOutline';
import { outlinerKey } from '../outliner/zoom';
import { revealLine } from '../outliner/reveal';
import { deckShapers } from './themes';

export interface Presenting {
  pageId: string;
  /** the line presented, when it isn't the whole page */
  rootId: string | null;
  /** the slide that's up, by id; `index` is where it was, for when an edit removes it */
  slideId: string;
  index: number;
  /** how many of the slide's lines are revealed, when the deck reveals them one at a time */
  step: number;
  /** when the clock started (the speaker view's timer) */
  startedAt: number;
  /** options changed by someone who can't save them (a reader): theirs for this presentation */
  local: Partial<DeckOptions>;
}

export const presenting = new Observable<Presenting | null>(null);

// ---------------- the deck ----------------

let cached: { key: string; version: number; shapers: number; deck: Deck; json: string } | null = null;

/**
 * The deck for what's being presented. The same object comes back until what's on the slides changes, so a
 * keystroke on some other page re-renders nothing here.
 */
export function deckFor(pageId: string, rootId: string | null, local: Partial<DeckOptions> = {}): Deck {
  const key = `${pageId}|${rootId ?? ''}|${JSON.stringify(local)}`;
  const shapers = deckShapers.get();
  if (cached && cached.key === key && cached.version === app.store.version && cached.shapers === shapers.version) return cached.deck;
  // a live query on a slide runs as it does on the page, so what's on the slide is what the workspace holds now
  let deck = buildDeck(app.store, pageId, { rootId, options: local, query: (q) => app.ws.query(q, { limit: 50, vars: { currentpage: pageId } }), members: app.members() });
  for (const s of shapers.list) {
    try {
      const out = s.fn(deck);
      if (out && Array.isArray((out as Deck).slides)) deck = out as Deck;
    } catch (e) {
      console.error(`[plugin ${s.owner}] slides.shape`, e);
    }
  }
  const json = JSON.stringify(deck);
  if (cached && cached.key === key && cached.json === json) deck = cached.deck;
  cached = { key, version: app.store.version, shapers: shapers.version, deck, json };
  return deck;
}

export function currentDeck(): Deck | null {
  const p = presenting.get();
  return p ? deckFor(p.pageId, p.rootId, p.local) : null;
}

/** where the presentation is in a deck: the slide it was on if it's still there, else the one now in its place */
export function placeIn(deck: Deck, p: Presenting): number {
  const i = deck.slides.findIndex((s) => s.id === p.slideId);
  return i >= 0 ? i : Math.max(0, Math.min(deck.slides.length - 1, p.index));
}

// ---------------- starting and stopping ----------------

const HASH = /^#slide=(\d+)$/;
/** an entry was added to the browser's history when the presentation began, so Back ends it */
let pushed = false;
/** the address hasn't been given its slide yet: the page was only just navigated to, and the router's own
    entry for that has to land first (it's queued), or the slide would be written onto the page being left */
let entering: ReturnType<typeof setTimeout> | null = null;

function setHash(n: number | null, push = false) {
  const url = location.pathname + location.search + (n ? `#slide=${n}` : '');
  try {
    if (push) history.pushState(history.state, '', url);
    else history.replaceState(history.state, '', url);
  } catch {
    // a sandboxed frame may refuse: the address just doesn't follow the slides
  }
}

/** give the address its slide as a presentation begins */
function enterAddress(navigated: boolean) {
  const go = () => {
    entering = null;
    const p = presenting.get();
    if (!p) return;
    // arriving on an address that already names a slide (a reload, a link) adds nothing to go back through
    pushed = !HASH.test(location.hash);
    setHash(placeIn(deckFor(p.pageId, p.rootId, p.local), p) + 1, pushed);
  };
  if (entering) clearTimeout(entering);
  if (navigated) entering = setTimeout(go, 0);
  else go();
}

function announce(name: string, detail: unknown) {
  app.hooks.dispatchEvent(new CustomEvent(name, { detail }));
}

function detail(deck: Deck, i: number, step: number) {
  const s = deck.slides[i];
  return { pageId: deck.pageId, index: i, number: i + 1, count: deck.slides.length, step, slide: s ?? null };
}

export interface PresentOptions {
  /** present this line and what's under it */
  rootId?: string | null;
  /** start at the slide this line is on */
  at?: string | null;
  /** start at this slide (1-based) */
  slide?: number;
}

/** Present a page (by default, what the active panel shows). Returns false when there's nothing to present. */
export function present(pageId?: string | null, o: PresentOptions = {}): boolean {
  const shown = shownOutline();
  const id = pageId ?? shown?.pageId;
  if (!id || !app.store.page(id)) {
    app.toast({ title: 'Open a page to present it', ttl: 3000 });
    return false;
  }
  // presenting what the panel is zoomed into presents that line, unless a line was asked for
  const rootId = o.rootId !== undefined ? o.rootId : shown?.pageId === id ? shown.rootId : null;
  const deck = deckFor(id, rootId);
  if (!deck.slides.length) {
    app.toast({ title: 'Nothing to present yet', message: 'This page has no lines.', ttl: 3000 });
    return false;
  }
  // the panel has to show the page: the presentation ends when it shows another
  const navigated = shown?.pageId !== id;
  if (navigated) app.openPage(id, { focus: rootId });
  let index = o.slide ? o.slide - 1 : o.at ? slideOfBlock(deck, app.store, o.at) : 0;
  index = Math.max(0, Math.min(deck.slides.length - 1, index));
  app.stopEditing();
  const was = presenting.get();
  presenting.set({ pageId: id, rootId, slideId: deck.slides[index].id, index, step: 0, startedAt: Date.now(), local: {} });
  if (!was) {
    enterAddress(navigated);
    announce('present.start', detail(deck, index, 0));
    track('app.present');
  } else if (!entering) setHash(index + 1);
  announce('present.slide', detail(deck, index, 0));
  return true;
}

/**
 * End the presentation. `reveal`: show the line the last slide was made from, where the page was left.
 * `navigated`: it's ending because the panel went somewhere else, so the address is no longer this
 * presentation's to put back. `fromHistory`: Back already took the slide's entry away.
 */
export function stopPresenting(o: { reveal?: boolean; edit?: boolean; fromHistory?: boolean; navigated?: boolean } = {}) {
  const p = presenting.get();
  if (!p) return;
  const deck = deckFor(p.pageId, p.rootId, p.local);
  const index = placeIn(deck, p);
  const slide = deck.slides[index] as Slide | undefined;
  presenting.set(null);
  if (entering) {
    // it ended before the address was given its slide: there's nothing to take back
    clearTimeout(entering);
    entering = null;
  } else if (!o.fromHistory && !o.navigated) {
    if (pushed) history.back();
    else setHash(null);
  }
  pushed = false;
  announce('present.end', detail(deck, index, p.step));
  const blockId = slide?.blockId && slide.blockId !== p.rootId ? slide.blockId : null;
  if (!blockId || !(o.reveal || o.edit) || o.navigated) return;
  const shown = shownOutline();
  if (shown?.pageId !== p.pageId) return;
  const key = outlinerKey(app.activePanel.id, p.pageId, shown.rootId);
  if (o.edit && !app.readOnly.get()) app.edit(key, blockId, -1);
  revealLine(key, blockId, shown.rootId);
}

/** on load: an address ending #slide=N presents the page it names, at that slide */
export function presentFromAddress(): boolean {
  const m = HASH.exec(location.hash);
  if (!m || presenting.get()) return false;
  const shown = shownOutline();
  if (!shown) return false;
  return present(shown.pageId, { slide: Number(m[1]) });
}

/**
 * Back (or an address without a slide) ends the presentation; the page under it stays where it is. An
 * address that names a slide while nothing is being presented is an entry left by a presentation that ended
 * some other way: it's just the page.
 */
export function watchAddress(): () => void {
  const onPop = () => {
    const named = HASH.test(location.hash);
    if (presenting.get() && !named && !entering) stopPresenting({ fromHistory: true, reveal: true });
    else if (!presenting.get() && named) setHash(null);
  };
  window.addEventListener('popstate', onPop);
  return () => window.removeEventListener('popstate', onPop);
}

// ---------------- moving ----------------

function move(deck: Deck, index: number, step: number) {
  const p = presenting.get();
  if (!p) return;
  const i = Math.max(0, Math.min(deck.slides.length - 1, index));
  const s = deck.slides[i];
  const st = Math.max(0, Math.min(s.steps, step));
  if (i === placeIn(deck, p) && st === p.step && s.id === p.slideId) return;
  presenting.set({ ...p, slideId: s.id, index: i, step: st });
  if (!entering) setHash(i + 1);
  announce('present.slide', detail(deck, i, st));
}

/**
 * Something the slide that's up wants a press of Next for before the deck moves on: a video that hasn't been
 * played. The presenter sets it (it knows what's on the stage); it answers true when it took the press.
 */
export const nextGate: { take: (() => boolean) | null } = { take: null };

/** the next step of this slide, or the next slide; `whole` skips the steps (and anything waiting to play) */
export function nextSlide(whole = false) {
  const p = presenting.get();
  const deck = currentDeck();
  if (!p || !deck) return;
  if (!whole && nextGate.take?.()) return;
  const i = placeIn(deck, p);
  if (!whole && p.step < deck.slides[i].steps) move(deck, i, p.step + 1);
  // at the end there's nowhere to go: one press too many leaves the last slide as it is
  else if (i < deck.slides.length - 1) move(deck, i + 1, 0);
}

/** back a step, or to the previous slide with all its lines showing */
export function prevSlide(whole = false) {
  const p = presenting.get();
  const deck = currentDeck();
  if (!p || !deck) return;
  const i = placeIn(deck, p);
  if (!whole && p.step > 0) move(deck, i, p.step - 1);
  else if (i > 0) move(deck, i - 1, whole ? 0 : deck.slides[i - 1].steps);
}

/** to a slide by its place in the deck (from 0), with nothing revealed yet */
export function goToSlide(index: number) {
  const deck = currentDeck();
  if (deck) move(deck, index, 0);
}

export function restartClock() {
  const p = presenting.get();
  if (p) presenting.set({ ...p, startedAt: Date.now() });
}

// ---------------- options ----------------

/**
 * Change how this page presents. It's saved with the page for everyone, as one step that isn't undone by ⌘Z
 * (it isn't an edit to the page); someone who can only read keeps the change for this presentation.
 */
export function setDeckOptions(patch: Partial<DeckOptions>) {
  const p = presenting.get();
  if (!p) return;
  if (app.readOnly.get()) {
    presenting.set({ ...p, local: { ...p.local, ...patch } });
    return;
  }
  const saved = app.store.setting<Partial<DeckOptions>>(deckSettingId(p.pageId));
  app.ws.untracked(() => app.ws.setSetting(deckSettingId(p.pageId), { ...(saved && typeof saved === 'object' ? saved : {}), ...patch }));
}

export function shownOptions(): DeckOptions | null {
  const p = presenting.get();
  return p ? deckOptions(app.store, p.pageId, p.local) : null;
}
