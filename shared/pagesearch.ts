// What a page says to search: its title and its property values as a person reads them (choice labels,
// people's names, linked pages' titles, dates as written), and which of them a search's words were found in.
import type { Collection, Field, Member, Page } from './types';
import type { Store } from './store';
import { journalTitle } from './dates';
import { parseInline, plainText } from './inline';

/** lower case, without accents: how search compares text */
export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** a stored date (YYYY-MM-DD, optionally with THH:MM) as written: "Nov 12, 2026 14:30". Always with its
    year, so the text doesn't depend on the day it's read. */
export function writtenDate(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(v);
  if (!m || !MONTHS[+m[2] - 1]) return v;
  return `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}${m[4] ? ' ' + m[4] : ''}`;
}

const list = (v: unknown): unknown[] => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]);

const fileName = (url: string) => {
  const name = url.split('/').pop() ?? '';
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/** a page's title as shown: a journal day by its date */
const shownTitle = (p: Page) => (p.journalDate ? journalTitle(p.journalDate) : p.title || '');

/** A property's values as a person reads them, one string per value. Types with nothing to read
    (checkboxes, images, formulas, which only the app computes) give none. */
export function displayValues(f: Field, v: unknown, store: Store, members: Member[]): string[] {
  const vs = list(v);
  switch (f.type) {
    case 'choice':
      return vs.map((x) => f.choices?.find((c) => c.id === x)?.label ?? String(x));
    case 'user':
      return vs.map((x) => members.find((m) => m.id === x)?.name ?? String(x));
    case 'record':
      return vs.flatMap((x) => {
        const p = store.page(String(x));
        return p ? [shownTitle(p)] : [];
      });
    case 'datetime':
      return vs.map((x) => writtenDate(String(x)));
    case 'tag':
      return vs.map((x) => '#' + String(x).replace(/^#/, ''));
    case 'file':
      return vs.map((x) => fileName(String(x)));
    case 'text':
    case 'number':
    case 'url':
      return vs.map(String);
    default:
      return [];
  }
}

/** what else a value is found by, besides how it reads: a date as stored (2026-11-12), a file's or image's address */
const alsoFoundBy = (f: Field, v: unknown): string[] => (f.type === 'datetime' || f.type === 'file' || f.type === 'image' ? list(v).map(String) : []);

function buildText(p: Page, store: Store, members: Member[]): string {
  const parts = [p.title ?? ''];
  if (p.journalDate) parts.push(journalTitle(p.journalDate));
  for (const f of store.collection(p.collectionId)?.fields ?? []) {
    const v = p.props?.[f.id];
    if (v === undefined || v === null || v === '') continue;
    parts.push(...displayValues(f, v, store, members), ...alsoFoundBy(f, v));
  }
  // one value per line, so a phrase can't match across two properties
  return norm(parts.join('\n'));
}

interface TextCache {
  version: number;
  members: string;
  texts: Map<string, string>;
}
const caches = new WeakMap<Store, TextCache>();

/**
 * The text of each page that words are matched against: its title, then its property values as displayed.
 * A page's text depends on more than the page (a renamed option, person or linked page changes it), so the
 * texts are kept per store and thrown away whenever the store changes. While a query is being typed nothing
 * changes, and each keystroke compares against text that's already built.
 */
export function pageTexts(store: Store, members: Member[]): (p: Page) => string {
  const sig = members.map((m) => m.id + '=' + m.name).join('|');
  let c = caches.get(store);
  if (!c || c.version !== store.version || c.members !== sig) {
    c = { version: store.version, members: sig, texts: new Map() };
    caches.set(store, c);
  }
  const texts = c.texts;
  return (p) => {
    let t = texts.get(p.id);
    if (t === undefined) {
      t = buildText(p, store, members);
      texts.set(p.id, t);
    }
    return t;
  };
}

/** one thing a page says: its title, one property's values as displayed, or one of its lines */
export interface PagePart {
  kind: 'title' | 'prop' | 'line';
  /** `prop`: the property */
  field?: Field;
  /** `prop`: the stored values */
  values?: unknown[];
  /** `line`: its position among the page's lines, depth first (a preview shows the first few) */
  index?: number;
  /** as displayed */
  text: string;
  /** what words are compared against: `text`, and what else a value is found by, normalized */
  norm: string;
}

/** a line as written, when no reader's wording is given */
const plainLine = (store: Store) => (raw: string) => plainText(parseInline(raw), (id) => store.block(id)?.text);

function buildParts(p: Page, store: Store, members: Member[], lineText: (raw: string) => string): PagePart[] {
  const parts: PagePart[] = [{ kind: 'title', text: shownTitle(p) || 'Untitled', norm: norm(shownTitle(p) || 'Untitled') }];
  for (const f of store.collection(p.collectionId)?.fields ?? []) {
    const values = list(p.props?.[f.id]);
    const text = displayValues(f, values, store, members).join(', ');
    // a value that reads as nothing (a tick, a picture) isn't found by what it's stored as either
    if (text) parts.push({ kind: 'prop', field: f, values, text, norm: norm([text, ...alsoFoundBy(f, values)].join('\n')) });
  }
  store.flatten(p.id).forEach(({ block }, index) => {
    const text = lineText(block.text ?? '').replace(/\s+/g, ' ').trim();
    if (text) parts.push({ kind: 'line', index, text, norm: norm(text) });
  });
  return parts;
}

interface PartCache {
  version: number;
  members: string;
  lineText: unknown;
  parts: Map<string, PagePart[]>;
}
const partCaches = new WeakMap<Store, PartCache>();

/**
 * Everything a page says, piece by piece: its title, each property's values as displayed, and each of its own
 * lines (`lineText` words a line as its reader sees it; without it, as written). Where `pageTexts` answers
 * "does this page match", the parts also say where. Kept per store and thrown away when the store changes,
 * like `pageTexts`, so a search being typed compares against parts that are already built.
 */
export function pageParts(store: Store, members: Member[], lineText?: (raw: string) => string): (p: Page) => PagePart[] {
  const sig = members.map((m) => m.id + '=' + m.name + '=' + m.handle).join('|');
  let c = partCaches.get(store);
  if (!c || c.version !== store.version || c.members !== sig || c.lineText !== lineText) {
    c = { version: store.version, members: sig, lineText, parts: new Map() };
    partCaches.set(store, c);
  }
  const parts = c.parts;
  const line = lineText ?? plainLine(store);
  return (p) => {
    let ps = parts.get(p.id);
    if (!ps) {
      ps = buildParts(p, store, members, line);
      parts.set(p.id, ps);
    }
    return ps;
  };
}

/** the tags in a page's tag properties, without their # */
export function pageTags(p: Page, store: Store): string[] {
  const out: string[] = [];
  for (const f of store.collection(p.collectionId)?.fields ?? []) {
    if (f.type !== 'tag') continue;
    for (const t of list(p.props?.[f.id])) out.push(String(t).replace(/^#/, ''));
  }
  return out;
}

/**
 * How well a page's title answers the words searched for: 4 when the title is exactly them, 3 when it starts
 * with them, 2 when it holds every word, 1 when it holds some, 0 when the match is all in its properties.
 */
export function titleRank(p: Page, words: string[]): number {
  if (!words.length) return 0;
  const t = norm(shownTitle(p));
  const hits = words.filter((w) => t.includes(w)).length;
  if (!hits) return 0;
  if (hits < words.length) return 1;
  const phrase = words.join(' ');
  return t === phrase ? 4 : t.startsWith(phrase) ? 3 : 2;
}

export interface PropMatch {
  field: Field;
  /** the values, as displayed, that hold one of the words: all of a single value, only the matching ones of several */
  values: string[];
}

/** Why a page matched: its properties in which one of the words is found, in the collection's order.
    `words` are a query's positive terms (`searchTerms`); a #tag term is found in tag values. */
export function matchingProps(p: Page, words: string[], store: Store, members: Member[]): PropMatch[] {
  const ws = words.map(norm).filter(Boolean);
  if (!ws.length) return [];
  const out: PropMatch[] = [];
  for (const f of store.collection(p.collectionId)?.fields ?? []) {
    const raw = list(p.props?.[f.id]);
    if (!raw.length) continue;
    const shown = displayValues(f, raw, store, members);
    // a linked page that's gone has no value to show, so values and what they're stored as can't be paired by index
    const values = f.type === 'datetime' ? shown.filter((s, i) => ws.some((w) => norm(s).includes(w) || String(raw[i]).toLowerCase().includes(w))) : shown.filter((s) => ws.some((w) => norm(s).includes(w)));
    if (values.length) out.push({ field: f, values });
  }
  return out;
}

/** types whose value is a picture or a tick: nothing to read in a line of text */
const unread = (f: Field) => f.type === 'checkbox' || f.type === 'image';

/**
 * The properties a collection shows about a page where pages are listed compactly: what its boards put on a
 * card and its tables in their columns, the first such view's first. A board's cards sit under their
 * column, so its grouping comes before its card properties; a table with no chosen columns shows them all.
 */
export function keyFields(c: Collection | undefined): Field[] {
  const out: Field[] = [];
  for (const v of c?.views ?? []) {
    if (v.type !== 'board' && v.type !== 'table') continue;
    const ids = v.type === 'board' ? [...(v.groupFieldId ? [v.groupFieldId] : []), ...(v.fieldIds ?? [])] : (v.fieldIds ?? c!.fields.map((f) => f.id));
    for (const id of ids) {
      const f = c!.fields.find((x) => x.id === id);
      if (f && !unread(f) && !out.includes(f)) out.push(f);
    }
  }
  return out;
}

const filled = (p: Page, f: Field) => f.type === 'formula' || list(p.props?.[f.id]).length > 0;

/**
 * The properties to show beside a page in a list of results, at most `max`: first the ones the query filters
 * on (`named`, so a result shows the status or date that made it match), then the collection's key
 * properties. Empty ones and the ones in `skip` (already shown as the reason for the match) are left out.
 */
export function resultFields(p: Page, c: Collection | undefined, named: Field[], skip: Field[], max: number): Field[] {
  const out: Field[] = [];
  for (const f of [...named, ...keyFields(c)]) {
    if (out.length >= max) break;
    if (!unread(f) && !out.includes(f) && !skip.includes(f) && filled(p, f)) out.push(f);
  }
  return out;
}
