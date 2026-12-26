// How the palette ranks what a few typed letters could mean: how well a name answers them, the days a
// word like "to" is the start of, and what the person picked before when they typed the same thing.
// Plain functions over plain data (the picks are stored on the device by the app), so tests use them as is.
import { norm } from './pagesearch';

/** how far apart the kinds of match are: nothing ranked within a kind (recency, length) can reach the next */
export const TIER = 1000;

// ---------------- names ----------------
// The one matcher for everything found by name: ⌘K and ⌘P, the editor's [[ (( # @ menus, and the pickers
// for a page-link property, a relation or a filter. Each says how well a name answers what's typed and which
// parts of the name matched, so a row can mark them.

const isWordCode = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || (c > 127 && /[\p{L}\p{N}]/u.test(String.fromCharCode(c)));
const wordStart = (s: string, i: number) => i < s.length && isWordCode(s.charCodeAt(i)) && (i === 0 || !isWordCode(s.charCodeAt(i - 1)));
const words = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;

/** A name as it's compared: lower case, without accents, with runs of spaces as one and none at the ends.
    `from`/`to` say where each of its characters came from in the name as written; absent when nothing moved. */
interface Folded {
  text: string;
  from?: Int32Array;
  to?: Int32Array;
}

/** plain ASCII with no run of spaces and none in front: folds letter for letter (spaces at the end are cut) */
function plain(s: string): boolean {
  let prev = true;
  let run = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 127) return false;
    const sp = isSpace(c);
    if (sp && prev) run = true;
    else if (!sp && run) return false;
    prev = sp;
  }
  return true;
}

function build(s: string): Folded {
  if (plain(s)) return { text: s.toLowerCase().replace(/[\t\n\r]/g, ' ').trimEnd() };
  let text = '';
  const from: number[] = [];
  const to: number[] = [];
  let space = -1;
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i)!;
    const len = cp > 0xffff ? 2 : 1;
    const ch = s.slice(i, i + len);
    if (cp < 128 ? isSpace(cp) : /\s/u.test(ch)) {
      if (text && space < 0) space = i;
    } else {
      const f = cp < 128 ? ch.toLowerCase() : norm(ch);
      // an accent written as its own character belongs to the letter before it
      if (!f) {
        if (to.length) to[to.length - 1] = i + len;
      } else {
        if (space >= 0) {
          text += ' ';
          from.push(space);
          to.push(space + 1);
          space = -1;
        }
        for (let k = 0; k < f.length; k++) from.push(i), to.push(i + len);
        text += f;
      }
    }
    i += len;
  }
  return { text, from: Int32Array.from(from), to: Int32Array.from(to) };
}

// Folding depends only on the string, so it's kept by string: a name is folded once however many menus
// and keystrokes compare against it, and an edit elsewhere in the workspace doesn't throw it away.
let folds = new Map<string, Folded>();
function fold(s: string): Folded {
  let f = folds.get(s);
  if (!f) {
    f = build(s);
    if (folds.size >= 50_000) folds = new Map();
    folds.set(s, f);
  }
  return f;
}

/** What's typed, ready to compare: folded, its words, and its letters for a match by runs. */
export interface NameQuery {
  q: string;
  words: string[];
  letters: string;
}

export function nameQuery(typed: string): NameQuery | null {
  const q = fold(typed).text;
  if (!q) return null;
  return { q, words: words(q), letters: q.replace(/[^\p{L}\p{N}]+/gu, '') };
}

/** How a name matches: its score (below), its kind (6 exact … 1 by runs), and the parts of the name as
    written that matched, in order, as [start, end) pairs. */
export interface NameMatch {
  score: number;
  kind: number;
  spans: [number, number][];
}

/**
 * The letters typed found a run at a time, each run starting a word: "tdtw" is To Do This Week and "tomee"
 * Tom's meeting, but "toda" isn't "Sage roadmap" (letters found in order, scattered through a name, mean
 * nothing). The way with the fewest runs, and where its letters are; null when there's none.
 */
function runs(L: string, s: string): { runs: number; at: number[] } | null {
  if (!L || s.length > 200) return null;
  const memo = new Map<number, number>();
  const choice = new Map<number, number>();
  // fewest runs to match L[qi..], the previous letter having matched at prev
  const go = (qi: number, prev: number): number => {
    if (qi === L.length) return 0;
    const key = qi * 512 + prev + 1;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let best = Infinity;
    let pick = -1;
    // carry on the run: the next letter of the name
    if (prev >= 0 && s[prev + 1] === L[qi]) (best = go(qi + 1, prev + 1)), (pick = prev + 1);
    // or start a new run at a later word's start
    for (let i = s.indexOf(L[qi], prev + 1); i >= 0 && best > 1; i = s.indexOf(L[qi], i + 1)) {
      if (!wordStart(s, i)) continue;
      const r = go(qi + 1, i) + 1;
      if (r < best) (best = r), (pick = i);
    }
    memo.set(key, best);
    choice.set(key, pick);
    return best;
  };
  const n = go(0, -1);
  if (!Number.isFinite(n)) return null;
  const at: number[] = [];
  for (let qi = 0, prev = -1; qi < L.length; qi++) at.push((prev = choice.get(qi * 512 + prev + 1)!));
  return { runs: n, at };
}

/** the parts of the name as written that the folded ranges came from, in order, merged where they touch */
function spansOf(f: Folded, ranges: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of ranges.sort((x, y) => x[0] - y[0])) {
    const s = f.from ? f.from[a] : a;
    const e = f.to ? f.to[b - 1] : b;
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** where `w` first starts a word of `s`, or -1 */
function wordAt(s: string, w: string): number {
  for (let i = s.indexOf(w); i >= 0; i = s.indexOf(w, i + 1)) if (wordStart(s, i)) return i;
  return -1;
}

/**
 * How well a name answers what's typed: kind × TIER plus up to TIER/10 for a closer match within the kind (a
 * shorter name, an earlier position, fewer runs). The kinds, best first: the name is exactly it (6); starts
 * with it (5); a word in it starts with it ("Notes for today", 4); each typed word starts one of its words, in
 * any order ("noor berg" for Noor Bergström, "tk 0872" for TK-0872, 3); it's inside a word ("histogram" for
 * "to", 2); its letters start the name's words, a run at a time ("tdtw", 1; not with `loose: false`).
 * Null when none of these.
 */
export function nameMatch(typed: string | NameQuery | null, name: string, opts: { loose?: boolean } = {}): NameMatch | null {
  const nq = typeof typed === 'string' ? nameQuery(typed) : typed;
  if (!nq) return null;
  const f = fold(name);
  const s = f.text;
  if (!s) return null;
  const { q } = nq;
  const closer = (pos: number) => Math.max(0, 100 - Math.min(60, s.length / 2) - Math.min(30, pos));
  const one = (kind: number, score: number, ranges: [number, number][]): NameMatch => ({ kind, score: kind * TIER + score, spans: spansOf(f, ranges) });
  if (s === q) return one(6, 100, [[0, s.length]]);
  if (s.startsWith(q)) return one(5, closer(0), [[0, q.length]]);
  const w = wordAt(s, q);
  if (w >= 0) return one(4, closer(w), [[w, w + q.length]]);
  if (nq.words.length > 1) {
    const at = nq.words.map((x) => wordAt(s, x));
    if (at.every((i) => i >= 0)) return one(3, closer(0), at.map((i, k) => [i, i + nq.words[k].length]));
  }
  const i = s.indexOf(q);
  if (i >= 0 && q.length >= 2) return one(2, closer(i), [[i, i + q.length]]);
  if (opts.loose === false) return null;
  const r = runs(nq.letters, s);
  if (r) return one(1, Math.max(0, closer(0) - r.runs * 10), r.at.map((k) => [k, k + 1]));
  return null;
}

/**
 * How well a name answers what's typed, as `nameMatch` scores it; 0 when it doesn't match, and 1 for
 * anything when nothing is typed.
 */
export function matchScore(typed: string, name: string): number {
  const nq = nameQuery(typed);
  return nq ? (nameMatch(nq, name)?.score ?? 0) : 1;
}

export interface Ranked<T> {
  item: T;
  name: string;
  match: NameMatch;
}

/**
 * The items whose name matches what's typed, at most `limit`, for a menu: by kind of match, then the boost
 * (how recently a page was opened or changed; it only ranks, it never lets in what doesn't match), then the
 * order they came in when `keepOrder` (a view's order, tags by use), then the closer match, then A to Z, so
 * the list is the same on every keystroke. Matches by runs of letters show only when nothing holds what was
 * typed as typed, and never with `loose: false` (what's typed is a date, or would name a new tag).
 */
export function rankNames<T>(typed: string | NameQuery | null, items: Iterable<T>, name: (item: T) => string, opts: { limit: number; loose?: boolean; boost?: (item: T) => number; keepOrder?: boolean }): Ranked<T>[] {
  const nq = typeof typed === 'string' ? nameQuery(typed) : typed;
  if (!nq) return [];
  const hits: (Ranked<T> & { b: number; i: number })[] = [];
  let holds = false;
  let i = 0;
  for (const item of items) {
    const n = name(item);
    const m = nameMatch(nq, n, { loose: opts.loose !== false && !holds });
    i++;
    if (!m) continue;
    if (m.kind > 1) holds = true;
    hits.push({ item, name: n, match: m, b: opts.boost?.(item) ?? 0, i });
  }
  return (holds ? hits.filter((h) => h.match.kind > 1) : hits)
    .sort((a, b) => b.match.kind - a.match.kind || b.b - a.b || (opts.keepOrder ? a.i - b.i : 0) || b.match.score - a.match.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, opts.limit)
    .map(({ item, name, match }) => ({ item, name, match }));
}

// ---------------- days by the start of their word ----------------

/** the words for a day relative to today that the palette completes while they're typed */
export const DAY_WORDS = [
  { word: 'today', offset: 0 },
  { word: 'tomorrow', offset: 1 },
  { word: 'yesterday', offset: -1 },
] as const;

export type DayWord = (typeof DAY_WORDS)[number];

/** The day words what's typed is the start of: "to" is today and tomorrow, "toda" today. A single letter
    is the start of too much to offer a day for it; what was picked before can still bring one (`pickBoost`). */
export function dayCompletions(typed: string): DayWord[] {
  const q = norm(typed).trim();
  if (q.length < 2) return [];
  return DAY_WORDS.filter((d) => d.word.startsWith(q));
}

/** a pick's key for a day relative to today, so picking today's journal brings back today's, not that date's */
export const dayKey = (offset: number) => 'journal:' + (DAY_WORDS.find((d) => d.offset === offset)?.word ?? offset);

// ---------------- what was picked for what was typed ----------------

/** one thing picked from the palette, with what had been typed when it was */
export interface Pick {
  /** what was typed, normalized */
  q: string;
  /** what was picked: a page's id, a collection's ('c…'), a day's (`dayKey`), a command's ('cmd:…') */
  id: string;
  /** how often, each use counting less as it ages (see `weight`) */
  score: number;
  /** when it was last picked (ms) */
  at: number;
}

/** after this long, a pick counts half as much */
export const HALF_LIFE = 14 * 864e5;
/** how many picks are remembered */
export const PICKS_KEPT = 300;

const decay = (ms: number) => Math.pow(0.5, Math.max(0, ms) / HALF_LIFE);
const weight = (p: Pick, now: number) => p.score * decay(now - p.at);

/** remember that `id` was picked with `typed` typed; picking it again for the same thing adds to it */
export function addPick(list: readonly Pick[], typed: string, id: string, now = Date.now(), keep = PICKS_KEPT): Pick[] {
  const q = norm(typed).trim().replace(/\s+/g, ' ');
  if (!q) return [...list];
  const old = list.find((p) => p.q === q && p.id === id);
  const next: Pick = { q, id, score: (old ? weight(old, now) : 0) + 1, at: now };
  return [next, ...list.filter((p) => p !== old)]
    .sort((a, b) => weight(b, now) - weight(a, now))
    .slice(0, keep);
}

/** the most a person's picks can add: enough to rise above a better kind of match (TIER), not two */
export const MAX_BOOST = 1.6 * TIER;

/**
 * How much what was picked before lifts `id` now that `typed` is typed. A pick counts when what's typed now
 * is the start of what was typed then, so a page picked after typing "today" comes up from "t"; the closer
 * the two, the more. One pick lifts a little and repeats lift more, up to MAX_BOOST, fading as they age.
 */
export function pickBoost(list: readonly Pick[], typed: string, id: string, now = Date.now()): number {
  const q = norm(typed).trim().replace(/\s+/g, ' ');
  if (!q) return 0;
  let w = 0;
  for (const p of list) if (p.id === id && p.q.startsWith(q)) w += weight(p, now) * (0.5 + (0.5 * q.length) / p.q.length);
  return w ? MAX_BOOST * (1 - Math.pow(0.5, w)) : 0;
}

/** the ids picked before for what's typed, most lifted first: what can come up although nothing else brings it */
export function pickedFor(list: readonly Pick[], typed: string, now = Date.now()): string[] {
  const q = norm(typed).trim().replace(/\s+/g, ' ');
  if (!q) return [];
  const ids = [...new Set(list.filter((p) => p.q.startsWith(q)).map((p) => p.id))];
  return ids.sort((a, b) => pickBoost(list, q, b, now) - pickBoost(list, q, a, now));
}

/** picks as stored on the device; anything unreadable is an empty list */
export function parsePicks(raw: string | null | undefined): Pick[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is Pick => !!x && typeof x.q === 'string' && typeof x.id === 'string' && typeof x.score === 'number' && typeof x.at === 'number').slice(0, PICKS_KEPT);
  } catch {
    return [];
  }
}
