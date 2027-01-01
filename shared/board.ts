// A board's columns: which ones exist for the property it groups by, their order, which are shown, and
// which are folded. Plain functions, so the rules can be tested without a browser.
import type { Field, Page } from './types';

export interface BoardGroup {
  /** the property value the column stands for; '' is "no value" */
  id: string;
  label: string;
  color?: string;
  /** the "No <property>" column: the place for cards without a value, and where a drop clears it */
  none?: boolean;
}

/** what a board needs from the workspace to name its columns */
export interface BoardNames {
  /** the people a `user` property can hold */
  members: { id: string; name: string }[];
  /** a linked page's title, for `record` properties */
  title: (pageId: string) => string;
}

/** the column a page's card sits in: its value for the grouping property (the first one, if it holds several) */
export function groupKey(f: Field | undefined, p: Page): string {
  if (!f) return '';
  const v = p.props?.[f.id];
  if (f.type === 'checkbox') return v ? 'true' : '';
  const one = Array.isArray(v) ? v[0] : v;
  return one === undefined || one === null ? '' : String(one);
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * The columns of a board grouped by `f`, in the order they're shown.
 * - Choices keep the order of their options, and a checkbox is Checked then Unchecked: that order means something.
 * - People, and values that come from the cards themselves (linked pages, text, tags…), have no order of
 *   their own, so they sort by name. A value column exists only while a card has that value.
 * - The "No <property>" column comes last.
 */
export function boardGroups(f: Field | undefined, pages: Page[], names: BoardNames): BoardGroup[] {
  if (!f) return [{ id: '', label: 'All' }];
  if (f.type === 'checkbox') return [{ id: 'true', label: 'Checked' }, { id: '', label: 'Unchecked' }];
  if (f.type === 'choice') return [...(f.choices ?? []).map((ch) => ({ id: ch.id, label: ch.label, color: ch.color })), { id: '', label: 'No ' + f.label, none: true }];
  if (f.type === 'user') return [...sortGroups(names.members.map((m) => ({ id: m.id, label: m.name }))), { id: '', label: 'Unassigned', none: true }];
  const seen = new Map<string, BoardGroup>();
  for (const p of pages) {
    const id = groupKey(f, p);
    if (id && !seen.has(id)) seen.set(id, { id, label: f.type === 'record' ? names.title(id) : id });
  }
  return [...sortGroups([...seen.values()], f.type === 'number'), { id: '', label: 'No ' + f.label, none: true }];
}

/** by name as a person reads it: case and accents don't matter, "Q2" comes before "Q10"; numbers by value */
export function sortGroups(groups: BoardGroup[], numeric = false): BoardGroup[] {
  return [...groups].sort((a, b) => (numeric ? Number(a.id) - Number(b.id) : 0) || byName.compare(a.label, b.label) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Each column's cards, in the order of `pages`. A card whose value has no column of its own (an option that
 * was deleted, a person who left) goes to the "No <property>" column rather than vanishing from the board.
 */
export function groupPages(groups: BoardGroup[], f: Field | undefined, pages: Page[]): Map<string, Page[]> {
  const by = new Map<string, Page[]>(groups.map((g) => [g.id, []]));
  for (const p of pages) (by.get(groupKey(f, p)) ?? by.get(''))?.push(p);
  return by;
}

/**
 * The columns to draw. An empty "No <property>" column stays out of the way: it shows while it has cards,
 * while a card is being dragged (dropping there clears the property), and when it's the only column there is.
 */
export function shownGroups(groups: BoardGroup[], count: (id: string) => number, dragging: boolean): BoardGroup[] {
  const others = groups.some((g) => !g.none);
  return groups.filter((g) => !g.none || dragging || !others || count(g.id) > 0);
}

/** `folded` with the column `id` folded if it was open, open if it was folded */
export function toggleFold(folded: readonly string[], id: string): string[] {
  return folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id];
}

/** every column but `id` folded */
export function foldOthers(groups: BoardGroup[], id: string): string[] {
  return groups.filter((g) => g.id !== id).map((g) => g.id);
}
