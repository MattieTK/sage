import { describe, expect, it } from 'vitest';
import { parseSchedule, describeSchedule, nextRun } from '../shared/schedule';

const iso = (t: number) => new Date(t).toISOString();

describe('parseSchedule', () => {
  it('reads the common phrasings', () => {
    expect(parseSchedule('weekdays at 9:00')).toEqual({ kind: 'weekly', days: [1, 2, 3, 4, 5], minute: 540 });
    expect(parseSchedule('every day at 6pm')).toEqual({ kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], minute: 1080 });
    expect(parseSchedule('daily at 18:30')).toEqual({ kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], minute: 1110 });
    expect(parseSchedule('every Monday and Thursday at 8am')).toEqual({ kind: 'weekly', days: [1, 4], minute: 480 });
    expect(parseSchedule('mon, wed, fri at 12am')).toEqual({ kind: 'weekly', days: [1, 3, 5], minute: 0 });
    expect(parseSchedule('every 2 hours')).toEqual({ kind: 'interval', minutes: 120 });
    expect(parseSchedule('hourly')).toEqual({ kind: 'interval', minutes: 60 });
  });
  it('rejects what it cannot read, and runs more often than every 5 minutes', () => {
    expect(parseSchedule('sometimes')).toBeNull();
    expect(parseSchedule('weekdays at 25:00')).toBeNull();
    expect(parseSchedule('every minute')).toBeNull();
    expect(parseSchedule('')).toBeNull();
  });
  it('describes a schedule back', () => {
    expect(describeSchedule(parseSchedule('weekdays at 9')!)).toBe('weekdays at 09:00');
    expect(describeSchedule(parseSchedule('every tue and thu at 7:05pm')!)).toBe('Tue, Thu at 19:05');
    expect(describeSchedule(parseSchedule('every 3 hours')!)).toBe('every 3 hours');
  });
});

describe('nextRun', () => {
  const weekdays9 = parseSchedule('weekdays at 9:00')!;
  it('finds the next local occurrence', () => {
    // Tuesday 27 Oct 2026, 08:00 in London (GMT, after the clocks went back on the 25th)
    expect(iso(nextRun(weekdays9, 'Europe/London', Date.parse('2026-10-27T08:00:00Z')))).toBe('2026-10-27T09:00:00.000Z');
    // already past 9:00 → tomorrow
    expect(iso(nextRun(weekdays9, 'Europe/London', Date.parse('2026-10-27T09:00:00Z')))).toBe('2026-10-28T09:00:00.000Z');
    // Friday after 9 → Monday
    expect(iso(nextRun(weekdays9, 'Europe/London', Date.parse('2026-10-30T10:00:00Z')))).toBe('2026-11-02T09:00:00.000Z');
  });
  it('keeps the wall-clock time across a DST change', () => {
    // London is BST (UTC+1) before 25 Oct 2026 and GMT after: 9:00 local is 08:00Z, then 09:00Z
    expect(iso(nextRun(weekdays9, 'Europe/London', Date.parse('2026-10-22T12:00:00Z')))).toBe('2026-10-23T08:00:00.000Z');
    expect(iso(nextRun(weekdays9, 'Europe/London', Date.parse('2026-10-23T12:00:00Z')))).toBe('2026-10-26T09:00:00.000Z');
    // New York 9:00 → 13:00Z (EDT) before 1 Nov 2026, 14:00Z (EST) after
    const daily9 = parseSchedule('daily at 9')!;
    expect(iso(nextRun(daily9, 'America/New_York', Date.parse('2026-10-31T14:00:00Z')))).toBe('2026-11-01T14:00:00.000Z');
    expect(iso(nextRun(daily9, 'America/New_York', Date.parse('2026-10-30T14:00:00Z')))).toBe('2026-10-31T13:00:00.000Z');
  });
  it('steps intervals on the clock', () => {
    expect(iso(nextRun({ kind: 'interval', minutes: 60 }, 'UTC', Date.parse('2026-10-27T08:20:00Z')))).toBe('2026-10-27T09:00:00.000Z');
  });
  it('falls back to UTC for an unknown timezone', () => {
    expect(iso(nextRun(weekdays9, 'Mars/Olympus', Date.parse('2026-10-27T08:00:00Z')))).toBe('2026-10-27T09:00:00.000Z');
  });
});
