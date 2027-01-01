// What the query box offers for the token at the caret, best match first. Plain functions over plain data,
// so the ranking is tested without a browser (test/query-suggest.test.ts).
import type { Collection, Field, Member } from '../../shared/types';
import { TASK_FLAGS } from '../../shared/types';
import { norm } from '../../shared/pagesearch';
import { SORT_KEY_HELP } from '../../shared/query';

export interface Suggestion {
  insert: string;
  label: string;
  desc?: string;
  icon: string;
}

/** the workspace as it is now: what suggestions are drawn from */
export interface SuggestSource {
  collections: Collection[];
  members: Member[];
  /** most used first */
  tags: { tag: string; count: number }[];
  /** titles of the pages a page-link property can point to (every page when it isn't limited to a collection) */
  pageTitles(collectionId?: string): string[];
}

export const FILTERS: Suggestion[] = [
  { insert: '@todo', label: '@todo', desc: 'open tasks', icon: 'ti-square' },
  { insert: '@done', label: '@done', desc: 'finished tasks', icon: 'ti-square-check' },
  { insert: '@task', label: '@task', desc: 'all tasks', icon: 'ti-checkbox' },
  { insert: '@overdue', label: '@overdue', desc: 'open tasks past their date', icon: 'ti-alarm' },
  { insert: '@due', label: '@due', desc: 'open tasks with a date', icon: 'ti-calendar-due' },
  { insert: '@due <= today', label: '@due <= today', desc: 'due today or earlier', icon: 'ti-calendar-due' },
  { insert: '@scheduled=@me', label: '@scheduled=@me', desc: 'on my journal', icon: 'ti-calendar-event' },
  { insert: '@me', label: '@me', desc: 'mentions me', icon: 'ti-user' },
  { insert: '@unassigned', label: '@unassigned', desc: 'tasks without a person', icon: 'ti-user-off' },
  { insert: '@page', label: '@page', desc: 'return pages instead of lines', icon: 'ti-file' },
  { insert: '@heading', label: '@heading', desc: 'headings', icon: 'ti-h-1' },
  { insert: '@artifact', label: '@artifact', desc: 'HTML artifacts', icon: 'ti-app-window' },
  { insert: '@link', label: '@link', desc: 'lines with a web link', icon: 'ti-link' },
  { insert: '@linkto=', label: '@linkto=', desc: 'lines linking to a page', icon: 'ti-file-symlink' },
  { insert: '@today', label: '@today', desc: 'dated today', icon: 'ti-calendar' },
  { insert: '@thisweek', label: '@thisweek', desc: 'dated this week', icon: 'ti-calendar-week' },
  { insert: '@modified_at >= "last week"', label: '@modified_at >= "last week"', desc: 'changed recently', icon: 'ti-clock-edit' },
  { insert: '@created_at = thismonth', label: '@created_at = thismonth', desc: 'created this month', icon: 'ti-clock-plus' },
  { insert: '@modified_by=@me', label: '@modified_by=@me', desc: 'last changed by me', icon: 'ti-user-edit' },
  { insert: '@sort=', label: '@sort=…', desc: 'order the results', icon: 'ti-arrows-sort' },
  { insert: '@archived', label: '@archived', desc: 'only archived pages (left out otherwise)', icon: 'ti-archive' },
  ...TASK_FLAGS.filter((f) => !['todo', 'done'].includes(f.status)).map((f) => ({ insert: '@' + f.query, label: '@' + f.query, desc: f.label.toLowerCase() + ' tasks', icon: f.icon || 'ti-flag' })),
];

/** a filter's own name, without the comparison a ready-made one carries: "due" for `@due <= today` */
const filterName = (f: Suggestion) => /^@([^\s=<>!]*)/.exec(f.insert)![1];

const quote = (s: string) => (/[\s"()]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/** the token being typed at the caret and its start offset */
export function tokenAt(v: string, caret: number): { token: string; start: number } {
  let i = caret;
  let inQuote = false;
  for (let j = 0; j < caret; j++) if (v[j] === '"') inQuote = !inQuote;
  while (i > 0) {
    const c = v[i - 1];
    if (c === '"') inQuote = !inQuote;
    if (!inQuote && /[\s()]/.test(c)) break;
    i--;
  }
  return { token: v.slice(i, caret), start: i };
}

/**
 * Accepting `insert` for the token that starts at `start`, with the caret at `caret`: where the replaced text
 * ends. A finished filter (`@todo`) replaces the rest of the word it was picked in (`@to|do` → `@todo`).
 * One that goes on (`@Projects.`, `@Projects.Status=`) replaces only the rest of the name at the caret, so
 * what follows stays (`@Proj|ects.Status=Done` → `@Projects.Status=Done`), and a separator it already ends
 * with isn't doubled.
 */
export function replaceEnd(v: string, start: number, caret: number, insert: string): number {
  let inQuote = false;
  for (let i = start; i < caret; i++) if (v[i] === '"') inQuote = !inQuote;
  let end = caret;
  if (insert.endsWith('=') || insert.endsWith('.')) {
    if (inQuote) {
      const close = v.indexOf('"', end);
      end = close < 0 ? v.length : close + 1;
    } else while (end < v.length && /[\p{L}\p{N}_-]/u.test(v[end])) end++;
    return v[end] === insert.at(-1) ? end + 1 : end;
  }
  while (end < v.length) {
    if (inQuote) {
      if (v[end] === '"') return end + 1;
    } else if (/[\s)]/.test(v[end])) break;
    else if (v[end] === '"') inQuote = true;
    end++;
  }
  return end;
}

// ---------------- match quality ----------------

/** the same text */
export const EXACT = 0;
/** what's typed starts the text */
export const PREFIX = 1;
/** what's typed starts one of its later words ("chen" in "Marcus Chen") */
export const WORD_PREFIX = 1.5;
/** what's typed is somewhere inside it ("pro" in "inprogress") */
export const INSIDE = 2;
/** its letters are there in order with others between, from the start of a word ("prjcts" in "Projects") */
export const SCATTERED = 3;

/** How well what's typed matches a text: EXACT, PREFIX, WORD_PREFIX, INSIDE or SCATTERED, lower being better; -1 for no match. */
export function matchQuality(typed: string, text: string): number {
  const q = norm(typed);
  const s = norm(text);
  if (!q) return PREFIX;
  if (s === q) return EXACT;
  if (s.startsWith(q)) return PREFIX;
  const words = s.split(/\s+/);
  if (words.length > 1 && words.some((w) => w.startsWith(q))) return WORD_PREFIX;
  if (s.includes(q)) return INSIDE;
  if (q.length < 2) return -1;
  for (const w of words) {
    if (w[0] !== q[0]) continue;
    let j = 0;
    for (let k = s.indexOf(w); k < s.length && j < q.length; k++) if (s[k] === q[j]) j++;
    if (j === q.length) return SCATTERED;
  }
  return -1;
}

interface Ranked<T> {
  item: T;
  quality: number;
}

/** The candidates that match what's typed, best first; equal matches keep the order they came in. `keys`
    are the texts a candidate goes by (a person's handle and name), and its best one counts. */
function ranked<T>(typed: string, items: T[], keys: (t: T) => string[], loosest = INSIDE): Ranked<T>[] {
  const out: Ranked<T>[] = [];
  for (const item of items) {
    let quality = -1;
    for (const k of keys(item)) {
      const m = matchQuality(typed, k);
      if (m >= 0 && (quality < 0 || m < quality)) quality = m;
    }
    if (quality >= 0 && quality <= loosest) out.push({ item, quality });
  }
  return out.sort((a, b) => a.quality - b.quality); // Array.prototype.sort is stable
}

/** Exact and prefix matches, then matches inside the text. Scattered letters are a last resort: they're
    offered only when nothing matched properly, which is what a slip of the hand looks like ("prjcts"). */
export function rank<T>(typed: string, items: T[], keys: (t: T) => string[], scattered = true): T[] {
  const strict = ranked(typed, items, keys);
  if (strict.length || !scattered) return strict.map((r) => r.item);
  return ranked(typed, items, keys, SCATTERED).map((r) => r.item);
}

// ---------------- suggestions ----------------

const resolveField = (c: Collection, idOrLabel: string): Field | undefined => {
  const l = idOrLabel.toLowerCase();
  return c.fields.find((f) => f.id === idOrLabel) ?? c.fields.find((f) => f.label.toLowerCase() === l);
};

const collectionByName = (src: SuggestSource, name: string) => {
  const n = name.toLowerCase();
  return src.collections.find((c) => c.name.toLowerCase() === n || c.id === name);
};

/** `@…`: filters, collections and people in one list by how well they match, not grouped by kind */
function topLevel(typed: string, src: SuggestSource): Suggestion[] {
  const people = src.members.filter((m) => !m.isAgent);
  const build = (loosest: number): Ranked<Suggestion>[] => {
    const filters = ranked(typed, FILTERS, (f) => [filterName(f)], loosest).slice(0, 8);
    const colls = ranked(typed, src.collections, (c) => [c.name], loosest)
      .slice(0, 3)
      .flatMap(({ item: c, quality }) => [
        { quality, item: { insert: `@${quote(c.name)}`, label: '@' + c.name, desc: 'everything in this collection', icon: c.icon ?? 'ti-folder' } },
        ...(c.fields.length ? [{ quality, item: { insert: `@${quote(c.name)}.`, label: `@${c.name}.…`, desc: 'filter by a property', icon: 'ti-forms' } }] : []),
      ]);
    // people are offered once something is typed: before that they'd be an arbitrary four
    const who = typed
      ? ranked(typed, people, (m) => [m.handle, m.name], loosest)
          .slice(0, 4)
          .map(({ item: m, quality }) => ({ quality, item: { insert: '@' + m.handle, label: '@' + m.handle, desc: m.name, icon: 'ti-user' } }))
      : [];
    return [...filters, ...colls, ...who].sort((a, b) => a.quality - b.quality);
  };
  const strict = build(INSIDE);
  return (strict.length ? strict : build(SCATTERED)).map((r) => r.item);
}

/** What to offer for the token at the caret: `#tag`, `@filter`, `@Collection.property` or `@Collection.property=value`. */
export function suggestFor(token: string, src: SuggestSource): Suggestion[] {
  if (token.startsWith('#')) {
    return rank(token.slice(1), src.tags, (t) => [t.tag])
      .slice(0, 10)
      .map((t) => ({ insert: '#' + t.tag, label: '#' + t.tag, desc: `${t.count} line${t.count === 1 ? '' : 's'}`, icon: 'ti-hash' }));
  }
  if (!token.startsWith('@')) return [];
  const body = token.slice(1).replace(/^"/, '');
  // @sort=key: the built-in keys, then the properties there are, each its natural way round
  const sort = /^sort[=:](-?)(.*)$/i.exec(body);
  if (sort) return sortKeys(sort[1], sort[2], src);
  // @Collection.Property=value
  const dot = body.indexOf('.');
  if (dot <= 0) return topLevel(body, src);
  const c = collectionByName(src, body.slice(0, dot).replace(/"$/, ''));
  if (!c) return [];
  const rest = body.slice(dot + 1);
  const eq = rest.search(/[=<>!]/);
  if (eq < 0) {
    const props: Suggestion[] = [
      ...c.fields.filter((f) => f.type !== 'formula').map((f) => ({ insert: `@${quote(c.name)}.${quote(f.label)}=`, label: f.label, desc: f.type, icon: 'ti-forms' })),
      { insert: `@${quote(c.name)}.Title=`, label: 'Title', desc: 'text', icon: 'ti-letter-case' },
      { insert: `@${quote(c.name)}.Modified >= `, label: 'Modified', desc: 'date', icon: 'ti-clock' },
      { insert: `@${quote(c.name)}.Created >= `, label: 'Created', desc: 'date', icon: 'ti-clock' },
    ];
    return rank(rest.replace(/^"/, ''), props, (s) => [s.label]);
  }
  const fname = rest.slice(0, eq).replace(/^"|"$/g, '');
  const op = /^[=<>!]+/.exec(rest.slice(eq))![0];
  const typed = rest.slice(eq + op.length).replace(/^"/, '');
  const f = resolveField(c, fname);
  const prefix = `@${quote(c.name)}.${quote(fname)}${op}`;
  if (f?.type === 'choice') return rank(typed, f.choices ?? [], (ch) => [ch.label]).map((ch) => ({ insert: prefix + quote(ch.label), label: ch.label, icon: 'ti-circle-dot' }));
  if (f?.type === 'user') {
    const me: Suggestion = { insert: prefix + '@me', label: '@me', icon: 'ti-user' };
    const people = src.members.filter((m) => !m.isAgent).map((m) => ({ insert: prefix + m.handle, label: m.name, icon: 'ti-user', handle: m.handle }));
    return rank(typed.replace(/^@/, ''), [{ ...me, handle: 'me' }, ...people], (s) => [s.handle, s.label])
      .slice(0, 9)
      .map(({ insert, label, icon }) => ({ insert, label, icon }));
  }
  const fnameLower = fname.toLowerCase();
  // a property the collection doesn't have has nothing to offer: the query is wrong, not unfinished
  if (!f && !['title', 'created', 'modified'].includes(fnameLower)) return [];
  if (f?.type === 'datetime' || (!f && (fnameLower === 'created' || fnameLower === 'modified'))) {
    const dates = ['today', '"this week"', '"next week"', 'thismonth'].map((d) => ({ insert: prefix + d, label: d.replace(/"/g, ''), icon: 'ti-calendar' }));
    return rank(typed, dates, (s) => [s.label]);
  }
  if (f?.type === 'record') {
    return rank(typed, src.pageTitles(f.filterCollection ?? undefined), (t) => [t], false)
      .slice(0, 8)
      .map((t) => ({ insert: prefix + quote(t), label: t, icon: 'ti-file' }));
  }
  // nothing to pick from: the one thing worth offering is the comparison with nothing, before a value is typed
  return typed ? [] : [{ insert: prefix + '""', label: 'is empty', icon: 'ti-circle-dashed' }];
}

function sortKeys(minus: string, typed: string, src: SuggestSource): Suggestion[] {
  const [key, dir] = typed.replace(/^"/, '').split(':');
  // a key already chosen: the other way round is what's left to offer
  const known = SORT_KEY_HELP.find((k) => k.key === key.toLowerCase());
  if (known && dir === undefined && !minus)
    return [
      { insert: `@sort=${known.key}`, label: known.key, desc: known.label, icon: 'ti-arrows-sort' },
      { insert: `@sort=${known.key}:${known.desc ? 'asc' : 'desc'}`, label: `${known.key}:${known.desc ? 'asc' : 'desc'}`, desc: 'the other way round', icon: 'ti-arrows-sort' },
    ];
  const builtIn = SORT_KEY_HELP.map((k) => ({ insert: `@sort=${minus}${k.key}`, label: k.key, desc: k.label, icon: 'ti-arrows-sort' }));
  const seen = new Set<string>();
  const props: Suggestion[] = [];
  for (const c of src.collections)
    for (const f of c.fields) {
      if (f.type === 'formula' || seen.has(f.label.toLowerCase())) continue;
      seen.add(f.label.toLowerCase());
      props.push({ insert: `@sort=${minus}${quote(f.label)}`, label: f.label, desc: `property (${f.type})`, icon: 'ti-forms' });
    }
  return rank(key, [...builtIn, ...props], (s) => [s.label]).slice(0, 10);
}

/** Whether the token at the caret is a whole filter as it stands. If it is, Enter runs the query; if it
    isn't (`@Pro`, `@Projects.`, `@Projects.Status=`, a #tag nobody uses), the first suggestion is
    highlighted and Enter takes it. `valid` says whether the token would run as a query by itself. */
export function isComplete(token: string, valid: (token: string) => boolean, src: SuggestSource): boolean {
  if (token.startsWith('#')) {
    const t = norm(token.slice(1));
    // #billing- and #area/ are prefixes by design
    return t.endsWith('-') || t.endsWith('/') ? src.tags.some((x) => norm(x.tag).startsWith(t)) : src.tags.some((x) => norm(x.tag) === t);
  }
  if (!token.startsWith('@')) return true;
  if (/[.=<>!:]$/.test(token)) return false;
  // a quote just opened, with nothing in it yet
  if (token.endsWith('"') && token.split('"').length % 2 === 0) return false;
  return valid(token);
}
