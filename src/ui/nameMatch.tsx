// Finding pages and lines by name in the editor's menus and the page pickers, with the matcher ⌘K uses
// (`nameMatch` in shared/jump.ts): which pages there are to find, how recency breaks ties, and how a row
// shows what matched.
import type { ReactNode } from 'react';
import type { Block, Page } from '../../shared/types';
import type { Store } from '../../shared/store';
import { nameMatch, nameQuery, rankNames, type NameMatch, type Ranked } from '../../shared/jump';
import { norm } from '../../shared/pagesearch';
import { app } from '../client/app';
import { pageTitle } from './actions';
import { displayText } from './outliner/tokens';

interface PageEntry {
  page: Page;
  title: string;
}

const entries = new WeakMap<Store, { version: number; list: PageEntry[] }>();
/** each page's entry, kept until the page changes (a changed page is a new object). A journal day's title
    is its date written out, which leaves out the year in the current year, so the entry knows its year. */
const entryOf = new WeakMap<Page, PageEntry & { year: number }>();

/** Every live page with its title as shown, kept per store version, so a menu ranks on each keystroke
    against a list that's already built. Typing in a line changes the store, so the list is rebuilt on each
    keystroke in [[: from entries kept per page, since writing a journal day's date costs about 2 ms for
    the journal's hundred-odd days (each title's folded form is kept by `nameMatch`, by string). */
export function pageEntries(store: Store = app.store): PageEntry[] {
  let c = entries.get(store);
  if (!c || c.version !== store.version) {
    const year = new Date().getFullYear();
    c = {
      version: store.version,
      list: store.livePages().map((page) => {
        let e = entryOf.get(page);
        if (!e || e.year !== year) entryOf.set(page, (e = { page, title: pageTitle(page), year }));
        return e;
      }),
    };
    entries.set(store, c);
  }
  return c.list;
}

const DAY = 864e5;

/** How much recency lifts a page among pages that match as well, as ⌘K had it before it learned picks: up
    to 30 for the pages opened last, up to 10 more for one changed in the last month. */
export function recencyBoost(): (pageId: string, updatedAt: number) => number {
  const rank = new Map(app.recentPages().map((id, i) => [id, 30 - i]));
  const now = Date.now();
  return (pageId, updatedAt) => (rank.get(pageId) ?? 0) + Math.max(0, Math.min(10, (updatedAt - now + 30 * DAY) / (3 * DAY)));
}

/** The pages whose title matches what's typed (`rankNames`), ties going to the recent ones. */
export function rankPages(q: string, opts: { limit: number; loose?: boolean; filter?: (p: Page) => boolean }): Ranked<Page>[] {
  const boost = recencyBoost();
  const list = opts.filter ? pageEntries().filter((e) => opts.filter!(e.page)) : pageEntries();
  return rankNames(q, list, (e) => e.title, { limit: opts.limit, loose: opts.loose, boost: (e) => boost(e.page.id, e.page.updatedAt) }).map((r) => ({ item: r.item.page, name: r.name, match: r.match }));
}

/** A row's label with the parts that matched marked, the same way in every menu. `from` is where `text`
    starts in the name that was matched: -1 for a tag's label, whose # wasn't part of it. */
export function Hit({ text, match, from = 0 }: { text: string; match: NameMatch | null | undefined; from?: number }): ReactNode {
  if (!match?.spans.length) return text;
  const out: ReactNode[] = [];
  let at = 0;
  for (const [s0, e0] of match.spans) {
    const s = Math.max(at, s0 - from);
    const e = Math.min(text.length, e0 - from);
    if (e <= s) continue;
    if (s > at) out.push(text.slice(at, s));
    out.push(
      <mark key={s} className="hit">
        {text.slice(s, e)}
      </mark>,
    );
    at = e;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/** a line's text as its reader sees it, on one line */
const lineText = (b: Block) => displayText(b.text ?? '').replace(/\s+/g, ' ').trim();

/** lines' text folded only to ask "is every word in it", kept by text */
let rough = new Map<string, string>();

/** how many of the best matches as written are read as shown and ranked again */
const SHORTLIST = 60;

/**
 * The lines whose text matches what's typed after ((, at most `limit`: by kind of match as the title menus
 * rank, then recent lines on recent pages first. Reading a line as shown (links as their titles, dates as
 * written) costs too much to do for every line on each keystroke (about 100 ms for 10,000 lines in a dev
 * build), so lines are first matched as written, and the best of those are read as shown and ranked again
 * by what they say. Runs of letters never count here: a long line has nearly any letters at word starts.
 */
export function rankLines(q: string, opts: { exclude?: string; limit: number }): { block: Block; page: Page; text: string; match: NameMatch }[] {
  const nq = nameQuery(q);
  if (!nq) return [];
  const boost = recencyBoost();
  const store = app.store;
  if (rough.size > 50_000) rough = new Map();
  const short: { b: Block; page: Page; m: NameMatch; s: number }[] = [];
  for (const b of store.blocks.values()) {
    if (b.deleted || b.id === opts.exclude || !b.text) continue;
    let r = rough.get(b.text);
    if (r === undefined) rough.set(b.text, (r = norm(b.text)));
    // every kind of match but runs has every word in it
    if (!nq.words.every((w) => r.includes(w))) continue;
    const page = store.page(b.pageId);
    if (!page) continue;
    const m = nameMatch(nq, b.text, { loose: false });
    if (m) short.push({ b, page, m, s: boost(page.id, b.updatedAt) });
  }
  short.sort((a, b) => b.m.kind - a.m.kind || b.s - a.s);
  return rankNames(nq, short.slice(0, SHORTLIST), (x) => lineText(x.b), { limit: opts.limit, loose: false, boost: (x) => x.s }).map((r) => ({ block: r.item.b, page: r.item.page, text: r.name, match: r.match }));
}
