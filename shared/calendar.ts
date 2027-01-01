// What a month calendar shows, worked out without a browser: which weeks, which pages on which day, and how
// many of a day's pages fit in the room it has.
import { addDays } from './dates';
import type { Page } from './types';

/** The weeks a month's calendar shows: whole weeks, from the one holding the 1st to the one holding the last
    day, so 4, 5 or 6 of them. `weekStart` is 0 (Sunday) to 6 (Saturday). */
export function monthWeeks(year: number, month: number, weekStart = 1): Date[][] {
  const first = new Date(year, month, 1);
  const last = new Date(year, month + 1, 0);
  const weeks: Date[][] = [];
  for (let d = addDays(first, -((first.getDay() - weekStart + 7) % 7)); d <= last; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  return weeks;
}

/** the first of a date property's values, when it is a date */
const dateValue = (v: unknown): string | null => {
  const one = Array.isArray(v) ? v[0] : v;
  return typeof one === 'string' && /^\d{4}-\d{2}-\d{2}/.test(one) ? one : null;
};

/** Pages by the day (YYYY-MM-DD) their date property falls on. Each day keeps the order the pages came in. */
export function pagesByDay(pages: Page[], fieldId: string): Map<string, Page[]> {
  const byDay = new Map<string, Page[]>();
  for (const p of pages) {
    const day = dateValue(p.props?.[fieldId])?.slice(0, 10);
    if (!day) continue;
    const list = byDay.get(day);
    if (list) list.push(p);
    else byDay.set(day, [p]);
  }
  return byDay;
}

/** A date property's value moved to another day. A time of day stays, and so do a multi-valued property's
    other dates. */
export function moveToDay(value: unknown, day: string): string | unknown[] {
  const moved = day + (dateValue(value)?.slice(10) ?? '');
  return Array.isArray(value) && value.length > 1 ? [moved, ...value.slice(1)] : moved;
}

/** how many lines of `line` px, `gap` px apart, fit in `height` px */
export function linesThatFit(height: number, line: number, gap: number): number {
  if (!(line > 0) || !(height > 0)) return 0;
  return Math.floor((height + gap) / (line + gap));
}

/** What a day with `total` pages shows in `slots` lines: all of them when they fit; otherwise one line fewer,
    with the last line saying how many more there are. */
export function dayOverflow(total: number, slots: number): { shown: number; more: number } {
  if (total <= slots) return { shown: total, more: 0 };
  const shown = Math.max(0, slots - 1);
  return { shown, more: total - shown };
}
