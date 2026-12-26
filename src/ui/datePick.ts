// What the date picker offers and what typed text means, apart from the component so it's tested without a browser.
import { addDays, formatDate, formatTime, fromIso, iso, parseDate, parseTime, today } from '../../shared/dates';

export interface QuickDate {
  label: string;
  date: string;
}

/** The quick buttons. A date that's set moves relative to itself, since the commonest change to one is to
    push it. With nothing set (`current` null) they're the nearest days, each named as the day it is. */
export function quickDates(current: string | null, now = new Date()): QuickDate[] {
  const t = today(now);
  if (current) {
    const from = fromIso(current);
    return [
      { label: 'Today', date: iso(t) },
      { label: '−1 day', date: iso(addDays(from, -1)) },
      { label: '+1 day', date: iso(addDays(from, 1)) },
      { label: '+1 week', date: iso(addDays(from, 7)) },
    ];
  }
  // the coming Monday; on a Sunday that's Tomorrow, so it's the one after
  let monday = addDays(t, (8 - t.getDay()) % 7 || 7);
  if (t.getDay() === 0) monday = addDays(monday, 7);
  return [
    { label: 'Today', date: iso(t) },
    { label: 'Tomorrow', date: iso(addDays(t, 1)) },
    { label: formatDate(iso(monday), { weekday: true, relative: false }), date: iso(monday) },
  ];
}

export interface TypedPick {
  date: string;
  /** the last day when the text names a range ("this week"); otherwise the same day */
  to: string;
  time: string | null;
}

/** What typed text picks. A date keeps `time` (the time already set) unless the text names one, and a time
    alone ("4pm") keeps `day`. `timeless` is for a picker that takes no time: there a time alone means nothing. */
export function typedPick(text: string, day: string, time: string | null, opts: { timeless?: boolean; now?: Date } = {}): TypedPick | null {
  const s = text.trim();
  if (!s) return null;
  const d = parseDate(s, opts.now);
  if (d) return { date: d.from, to: d.to, time: opts.timeless ? null : d.time ? formatTime(d.time.from) : time };
  const t = opts.timeless ? null : parseTime(s);
  return t ? { date: day, to: day, time: formatTime(t.from) } : null;
}
