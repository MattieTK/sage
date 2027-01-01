// The decisions behind the editor's menus ([[ (( # @ /) that need no editor to make: whether what's typed
// opens a menu, how titles and tags rank against it, and which side of the caret the menu goes.

import { rankNames, type Ranked } from '../../../shared/jump';

export type Kind = 'page' | 'block' | 'tag' | 'at' | 'slash';

export interface Trigger {
  kind: Kind;
  leadOffset: number;
  matchingString: string;
  replaceableString: string;
}

/** Whether the text ends inside inline code that's still being typed: a backtick opened and not yet closed. */
function inOpenCode(text: string): boolean {
  let open = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '`') open = !open;
  }
  return open;
}

/** The menu the text before the caret opens, if any. `inCode` says the caret is in code (inline code or a code
    block): what's typed there is the code itself, so no menu opens, and Enter can't turn `@waiting` into a link. */
export function detectTrigger(text: string, inCode = false): Trigger | null {
  if (inCode || inOpenCode(text)) return null;
  // inside {{query …}} the text is the query language (@todo, #tag), not links, dates or tags to insert
  if (/\{\{query\b(?:(?!\}\})[^\n])*$/.test(text)) return null;
  // A trigger can't reach past the end of a macro: after `{{query @todo}}` the @todo belongs to the query.
  const find = (re: RegExp) => {
    const m = re.exec(text);
    return m && !m[0].includes('}}') ? m : null;
  };
  let m: RegExpExecArray | null;
  if ((m = find(/\[\[([^\]\n]*)$/))) return { kind: 'page', leadOffset: m.index, matchingString: m[1], replaceableString: m[0] };
  if ((m = find(/\(\(([^)\n]*)$/))) return { kind: 'block', leadOffset: m.index, matchingString: m[1], replaceableString: m[0] };
  if ((m = find(/(^|\s)(#([^\s#[\]]*))$/))) return { kind: 'tag', leadOffset: m.index + m[1].length, matchingString: m[3], replaceableString: m[2] };
  // "@ the site" is an at sign in a sentence: what's looked up starts right after it
  if ((m = find(/(^|[\s(])(@((?:[^@\s][^@\n]{0,39})?))$/)) && !/\s\s$/.test(m[3])) return { kind: 'at', leadOffset: m.index + m[1].length, matchingString: m[3], replaceableString: m[2] };
  if ((m = find(/(^|\s)(\/([\w -]{0,24}))$/)) && !m[3].endsWith('  ')) return { kind: 'slash', leadOffset: m.index + m[1].length, matchingString: m[3], replaceableString: m[2] };
  return null;
}

// ---------------- ranking ----------------

/**
 * The `limit` items whose title matches what's typed, best first, with the parts that matched, ranked as
 * `rankNames` ranks (shared/jump.ts, the matcher ⌘K uses). Matches by runs of letters from word starts
 * ("tdtw") are a last resort: they show only when nothing holds what was typed, and never with
 * `loose: false` (what's typed is a date, or would name a new tag).
 */
export function rankTitles<T>(q: string, items: Iterable<T>, title: (item: T) => string, limit: number, opts: { loose?: boolean } = {}): Ranked<T>[] {
  return rankNames(q, items, title, { limit, loose: opts.loose });
}

/**
 * The tags to offer for what's typed after #. Nothing typed: the most used. Otherwise the tag itself, then
 * tags that start with it, then those with a part that starts with it ("bri" in customer/brightline), then
 * those that contain it; the more used first within each. `tags` comes most used first.
 */
export function rankTags<T extends { tag: string }>(q: string, tags: T[], limit: number): Ranked<T>[] {
  if (!q.trim()) return tags.slice(0, limit).map((item) => ({ item, name: item.tag, match: { kind: 0, score: 0, spans: [] } }));
  return rankNames(q, tags, (x) => x.tag, { limit, loose: false, keepOrder: true });
}

// ---------------- placement ----------------

/** Below this, a menu is too short to use: it moves to the roomier side rather than shrink further. */
export const MENU_MIN = 160;

/**
 * Which side of the caret's line a menu goes, and how tall it may be there. It opens below whenever it fits,
 * and above when it doesn't and there's more room. Once open it keeps its side while you type (`was`), so it
 * doesn't jump across the line as its rows change: it scrolls within the room it has, and only changes side
 * when that room is too small to use.
 */
export function placeMenu(p: { want: number; below: number; above: number; was: 'below' | 'above' | null }): { side: 'below' | 'above'; max: number } {
  const room = { below: p.below, above: p.above };
  const other = (s: 'below' | 'above') => (s === 'below' ? 'above' : 'below');
  let side: 'below' | 'above';
  if (!p.was) side = p.want <= p.below || p.below >= p.above ? 'below' : 'above';
  else side = room[p.was] >= Math.min(p.want, MENU_MIN) || room[p.was] >= room[other(p.was)] ? p.was : other(p.was);
  return { side, max: Math.max(0, Math.floor(room[side])) };
}
