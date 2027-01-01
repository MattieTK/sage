import { describe, expect, it } from 'vitest';
import { dayOverflow, linesThatFit, monthWeeks, moveToDay, pagesByDay } from '../shared/calendar';
import { iso } from '../shared/dates';
import type { Page } from '../shared/types';

const page = (id: string, props: Record<string, unknown>) => ({ id, props }) as unknown as Page;

describe('monthWeeks', () => {
  const span = (y: number, m: number, weekStart?: number) => {
    const w = monthWeeks(y, m, weekStart);
    return [w.length, iso(w[0][0]), iso(w[w.length - 1][6])];
  };
  it('shows only the weeks the month needs', () => {
    // February 2027 starts on a Monday and has 28 days: exactly four weeks
    expect(span(2027, 1)).toEqual([4, '2027-02-01', '2027-02-28']);
    // December 2026 starts on a Tuesday: five weeks, not a sixth from January
    expect(span(2026, 11)).toEqual([5, '2026-11-30', '2027-01-03']);
    // November 2026 starts on a Sunday, the last day of a Monday-first week: six weeks
    expect(span(2026, 10)).toEqual([6, '2026-10-26', '2026-12-06']);
  });
  it('starts weeks on the day asked for', () => {
    expect(span(2026, 10, 0)).toEqual([5, '2026-11-01', '2026-12-05']);
    expect(span(2027, 1, 0)).toEqual([5, '2027-01-31', '2027-03-06']);
  });
  it('gives every week seven consecutive days, across a clock change', () => {
    const days = monthWeeks(2026, 2).flat().map(iso); // March 2026: clocks change in Europe and the US
    expect(days.length % 7).toBe(0);
    expect(new Set(days).size).toBe(days.length);
    expect(days).toContain('2026-03-01');
    expect(days).toContain('2026-03-31');
    expect(monthWeeks(2026, 2).every((w) => w.every((d, i) => d.getDay() === (i + 1) % 7))).toBe(true);
  });
});

describe('pagesByDay', () => {
  it('groups by the date, ignoring a time, and keeps the order given', () => {
    const pages = [page('a', { due: '2026-11-19' }), page('b', { due: '2026-11-20T09:30' }), page('c', { due: '2026-11-19T15:00' }), page('d', {}), page('e', { due: null }), page('f', { due: 'soon' })];
    const by = pagesByDay(pages, 'due');
    expect([...by.keys()]).toEqual(['2026-11-19', '2026-11-20']);
    expect(by.get('2026-11-19')!.map((p) => p.id)).toEqual(['a', 'c']);
    expect(by.get('2026-11-20')!.map((p) => p.id)).toEqual(['b']);
  });
  it('places a multi-valued date by its first value', () => {
    expect([...pagesByDay([page('a', { due: ['2026-11-02', '2026-11-09'] })], 'due').keys()]).toEqual(['2026-11-02']);
  });
});

describe('moveToDay', () => {
  it('keeps the time of day and any further values', () => {
    expect(moveToDay('2026-11-19', '2026-11-21')).toBe('2026-11-21');
    expect(moveToDay('2026-11-19T15:00', '2026-11-21')).toBe('2026-11-21T15:00');
    expect(moveToDay(undefined, '2026-11-21')).toBe('2026-11-21');
    expect(moveToDay(['2026-11-02T08:00', '2026-11-09'], '2026-11-03')).toEqual(['2026-11-03T08:00', '2026-11-09']);
  });
});

describe('linesThatFit', () => {
  it('counts whole lines with gaps between them, not after the last', () => {
    expect(linesThatFit(21, 21, 3)).toBe(1);
    expect(linesThatFit(44.9, 21, 3)).toBe(1);
    expect(linesThatFit(45, 21, 3)).toBe(2);
    expect(linesThatFit(69, 21, 3)).toBe(3);
    expect(linesThatFit(20, 21, 3)).toBe(0);
  });
  it('fits nothing before anything is measured', () => {
    expect(linesThatFit(0, 21, 3)).toBe(0);
    expect(linesThatFit(100, 0, 3)).toBe(0);
    expect(linesThatFit(100, NaN, 3)).toBe(0);
  });
});

describe('dayOverflow', () => {
  it('shows everything that fits', () => {
    expect(dayOverflow(0, 3)).toEqual({ shown: 0, more: 0 });
    expect(dayOverflow(3, 3)).toEqual({ shown: 3, more: 0 });
  });
  it('gives the last line to "+N more" when not everything fits', () => {
    expect(dayOverflow(4, 3)).toEqual({ shown: 2, more: 2 });
    expect(dayOverflow(16, 3)).toEqual({ shown: 2, more: 14 });
    expect(dayOverflow(16, 1)).toEqual({ shown: 0, more: 16 });
    expect(dayOverflow(16, 0)).toEqual({ shown: 0, more: 16 });
  });
});
