import { describe, it, expect } from 'vitest';
import { relativeDay, splitDateValue, formatDate, iso, addDays, today } from '../shared/dates';
import { quickDates, typedPick } from '../src/ui/datePick';

describe('how far away a day is', () => {
  const now = new Date(2026, 10, 10, 15, 30); // Tue Nov 10 2026, mid-afternoon

  it('names the days next to today', () => {
    expect(relativeDay('2026-11-10', now)).toBe('today');
    expect(relativeDay('2026-11-11', now)).toBe('tomorrow');
    expect(relativeDay('2026-11-09', now)).toBe('yesterday');
  });
  it('counts days exactly for a fortnight either way', () => {
    expect(relativeDay('2026-11-19', now)).toBe('in 9 days');
    expect(relativeDay('2026-11-12', now)).toBe('in 2 days');
    expect(relativeDay('2026-11-23', now)).toBe('in 13 days');
    expect(relativeDay('2026-11-04', now)).toBe('6 days ago');
    expect(relativeDay('2026-10-28', now)).toBe('13 days ago');
  });
  it('rounds to weeks, months and years beyond that', () => {
    expect(relativeDay('2026-11-24', now)).toBe('in 2 weeks');
    expect(relativeDay('2026-12-03', now)).toBe('in 3 weeks');
    expect(relativeDay('2026-10-06', now)).toBe('5 weeks ago');
    expect(relativeDay('2027-01-10', now)).toBe('in 2 months');
    expect(relativeDay('2026-06-09', now)).toBe('5 months ago');
    expect(relativeDay('2027-11-10', now)).toBe('in 1 year');
    expect(relativeDay('2024-11-10', now)).toBe('2 years ago');
  });
  it('counts calendar days across a clock change', () => {
    // the hour that the clocks take or give back in spring and autumn isn't a day
    expect(relativeDay('2026-03-30', new Date(2026, 2, 28, 23))).toBe('in 2 days');
    expect(relativeDay('2026-10-26', new Date(2026, 9, 24, 23))).toBe('in 2 days');
  });
});

describe('the day and time in a stored date', () => {
  it('reads a property, a token in a line, and a day alone', () => {
    expect(splitDateValue('2026-11-19T15:00')).toEqual({ date: '2026-11-19', time: '15:00' });
    expect(splitDateValue('@2026-11-19T15:00')).toEqual({ date: '2026-11-19', time: '15:00' });
    expect(splitDateValue('2026-11-19')).toEqual({ date: '2026-11-19', time: null });
  });
  it('pads a short hour and drops seconds and zones', () => {
    expect(splitDateValue('2026-11-19T9:30')).toEqual({ date: '2026-11-19', time: '09:30' });
    expect(splitDateValue('2026-11-19T15:00:00.000Z')).toEqual({ date: '2026-11-19', time: '15:00' });
  });
  it('has no time when the time is impossible, and nothing when there is no date', () => {
    expect(splitDateValue('2026-11-19T25:00')).toEqual({ date: '2026-11-19', time: null });
    expect(splitDateValue('next week')).toBeNull();
    expect(splitDateValue('')).toBeNull();
    expect(splitDateValue(null)).toBeNull();
    expect(splitDateValue(undefined)).toBeNull();
  });
});

describe('the date picker’s quick buttons', () => {
  const now = new Date(2026, 10, 10); // Tue Nov 10 2026

  it('moves a date that is set relative to itself, not to today', () => {
    expect(quickDates('2026-11-19', now)).toEqual([
      { label: 'Today', date: '2026-11-10' },
      { label: '−1 day', date: '2026-11-18' },
      { label: '+1 day', date: '2026-11-20' },
      { label: '+1 week', date: '2026-11-26' },
    ]);
  });
  it('crosses months and years', () => {
    const q = quickDates('2026-12-31', now);
    expect(q.map((b) => b.date)).toEqual(['2026-11-10', '2026-12-30', '2027-01-01', '2027-01-07']);
    expect(quickDates('2026-03-01', now)[1].date).toBe('2026-02-28');
  });
  it('offers the nearest days when nothing is set, with next Monday named as the day it is', () => {
    const q = quickDates(null, now);
    expect(q.map((b) => b.date)).toEqual(['2026-11-10', '2026-11-11', '2026-11-16']);
    expect(q.map((b) => b.label)).toEqual(['Today', 'Tomorrow', formatDate('2026-11-16', { weekday: true, relative: false })]);
    expect(q[2].label).toMatch(/^Mon, Nov 16/);
  });
  it('never offers the same day twice', () => {
    // on a Monday the coming Monday is a week away; on a Sunday it would be tomorrow, so it's the one after
    expect(quickDates(null, new Date(2026, 10, 9)).map((b) => b.date)).toEqual(['2026-11-09', '2026-11-10', '2026-11-16']);
    expect(quickDates(null, new Date(2026, 10, 15)).map((b) => b.date)).toEqual(['2026-11-15', '2026-11-16', '2026-11-23']);
    for (let i = 0; i < 7; i++) {
      const q = quickDates(null, addDays(now, i));
      expect(new Set(q.map((b) => b.date)).size).toBe(3);
      expect(new Date(q[2].date + 'T00:00').getDay()).toBe(1);
    }
  });
});

describe('what typed text picks in the date picker', () => {
  const now = new Date(2026, 10, 10); // Tue Nov 10 2026
  const pick = (text: string, time: string | null, timeless = false) => typedPick(text, '2026-11-19', time, { now, timeless });

  it('keeps the time that is set when the text names only a day', () => {
    expect(pick('fri', '15:00')).toEqual({ date: '2026-11-13', to: '2026-11-13', time: '15:00' });
    expect(pick('tomorrow', null)).toEqual({ date: '2026-11-11', to: '2026-11-11', time: null });
  });
  it('lets a time in the text win', () => {
    expect(pick('fri 3pm', '09:00')).toEqual({ date: '2026-11-13', to: '2026-11-13', time: '15:00' });
    expect(pick('tomorrow 9:05', null)!.time).toBe('09:05');
  });
  it('takes a time alone as a new time for the same day', () => {
    expect(pick('4pm', '15:00')).toEqual({ date: '2026-11-19', to: '2026-11-19', time: '16:00' });
    expect(pick('16:30', null)).toEqual({ date: '2026-11-19', to: '2026-11-19', time: '16:30' });
    expect(pick('noon', null)!.time).toBe('12:00');
  });
  it('gives the last day of a range', () => {
    expect(pick('this week', null)).toEqual({ date: '2026-11-09', to: '2026-11-15', time: null });
  });
  it('is nothing until the text is a date', () => {
    expect(pick('', '15:00')).toBeNull();
    expect(pick('   ', '15:00')).toBeNull();
    expect(pick('fr', null)).toBeNull();
    expect(pick('soon', null)).toBeNull();
  });
  it('has no times where the picker takes none', () => {
    expect(pick('fri 3pm', null, true)).toEqual({ date: '2026-11-13', to: '2026-11-13', time: null });
    expect(pick('4pm', null, true)).toBeNull();
  });
  it('reads today from the clock when no date is given', () => {
    expect(typedPick('today', '2026-11-19', null)!.date).toBe(iso(today()));
  });
});
