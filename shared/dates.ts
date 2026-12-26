// Natural-language dates: "today", "next friday", "aug 13", "q1", "week 30", "in 3 days",
// "monday to friday", "2026-10-01..2026-10-31", "tomorrow 3pm". Ranges are inclusive ISO dates.

export interface DateRange {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD inclusive
  /** minutes since midnight */
  time?: { from: number; to: number };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export const pad = (n: number) => String(n).padStart(2, '0');
export const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const today = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate());
export const todayIso = () => iso(today());

const monthIndex = (s: string) => {
  const k = s.slice(0, 3).toLowerCase();
  const i = MONTHS.indexOf(k);
  if (i < 0) return -1;
  const full = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'][i];
  return full.startsWith(s.toLowerCase()) || s.length === 3 || (s.length === 4 && s.toLowerCase() === 'sept') ? i : -1;
};
const dayIndex = (s: string) => {
  const k = s.slice(0, 3).toLowerCase();
  const i = DAYS.indexOf(k);
  if (i < 0) return -1;
  const full = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][i];
  return full.startsWith(s.toLowerCase()) && s.length >= 2 ? i : -1;
};

function weekStartOf(d: Date, weekStart: number) {
  const diff = (d.getDay() - weekStart + 7) % 7;
  return addDays(d, -diff);
}

const range = (a: Date, b: Date): DateRange => ({ from: iso(a), to: iso(b) });
const day = (a: Date): DateRange => range(a, a);

function isoWeek(year: number, week: number, weekStart: number) {
  // ISO week 1 contains Jan 4th
  const jan4 = new Date(year, 0, 4);
  const start = addDays(weekStartOf(jan4, weekStart), (week - 1) * 7);
  return range(start, addDays(start, 6));
}

export function weekNumber(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

/** parse "3pm", "15:30", "noon", "morning" -> minutes range */
export function parseTime(s: string): { from: number; to: number } | null {
  s = s.trim().toLowerCase();
  if (s === 'noon') return { from: 720, to: 720 };
  if (s === 'midnight') return { from: 0, to: 0 };
  if (s === 'morning') return { from: 360, to: 719 };
  if (s === 'afternoon') return { from: 720, to: 1019 };
  if (s === 'evening') return { from: 1020, to: 1319 };
  let m = /^(\d{1,2}):(\d{2})\s*(am|pm)?$/.exec(s);
  if (m) {
    let h = Number(m[1]);
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    const v = h * 60 + Number(m[2]);
    return h < 24 ? { from: v, to: v } : null;
  }
  m = /^(\d{1,4})\s*(am|pm)$/.exec(s);
  if (m) {
    let h: number, min = 0;
    if (m[1].length > 2) {
      h = Number(m[1].slice(0, -2));
      min = Number(m[1].slice(-2));
    } else h = Number(m[1]);
    if (m[2] === 'pm' && h < 12) h += 12;
    if (m[2] === 'am' && h === 12) h = 0;
    if (h > 23 || min > 59) return null;
    return { from: h * 60 + min, to: h * 60 + min };
  }
  return null;
}

export function formatTime(min: number) {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

/** longer than any date people write; what's searched, linked or queried can be anything */
const MAX_DATE = 80;

export function parseDate(input: string, now = new Date(), weekStart = 1): DateRange | null {
  return input.length > MAX_DATE ? null : parse(input, now, weekStart, true);
}

/** `timed`: whether a time may still come off either end. One does, once: trying again on what's left doubles the work with every word. */
function parse(input: string, now: Date, weekStart: number, timed: boolean): DateRange | null {
  let s = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  const t0 = today(now);

  // ranges
  const rm = /^(.+?)\s*(?:\.\.| to | - |–)\s*(.+)$/.exec(s);
  if (rm && !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const a = parse(rm[1], now, weekStart, timed);
    let b = parse(rm[2], now, weekStart, timed);
    if (a && !b) {
      const bt = parseTime(rm[2]);
      if (bt && a.time) return { ...a, time: { from: a.time.from, to: bt.to } };
    }
    if (a && b) {
      if (a.time && b.time && b.from === b.to && /^\d/.test(rm[2]) && parseTime(rm[2])) b = { ...a, time: b.time };
      if (b.to < a.from) {
        // "9th to 12th" etc. may wrap; keep as is but swap
        return { from: b.from, to: a.to };
      }
      const r: DateRange = { from: a.from, to: b.to };
      if (a.time || b.time) r.time = { from: a.time?.from ?? 0, to: b.time?.to ?? 1439 };
      return r;
    }
  }

  // day + time combos: "tomorrow 3pm", "3pm wed", "monday at 9am"
  const parts = s.split(/ (?:at )?/);
  if (timed && parts.length >= 2) {
    const last = parts[parts.length - 1];
    const first = parts[0];
    const tl = parseTime(last);
    if (tl) {
      const d = parse(parts.slice(0, -1).join(' '), now, weekStart, false);
      if (d) return { ...d, time: tl };
    }
    const tf = parseTime(first);
    if (tf) {
      const d = parse(parts.slice(1).join(' '), now, weekStart, false);
      if (d) return { ...d, time: tf };
    }
  }

  // exact iso
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return day(new Date(+m[1], +m[2] - 1, +m[3]));
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return day(new Date(+m[3], +m[2] - 1, +m[1]));

  switch (s.replace(/ /g, '')) {
    case 'today':
    case 'tod':
      return day(t0);
    case 'tomorrow':
    case 'tom':
      return day(addDays(t0, 1));
    case 'yesterday':
    case 'yes':
      return day(addDays(t0, -1));
    case 'thisweek':
    case 'week': {
      const a = weekStartOf(t0, weekStart);
      return range(a, addDays(a, 6));
    }
    case 'nextweek': {
      const a = addDays(weekStartOf(t0, weekStart), 7);
      return range(a, addDays(a, 6));
    }
    case 'lastweek': {
      const a = addDays(weekStartOf(t0, weekStart), -7);
      return range(a, addDays(a, 6));
    }
    case 'thismonth':
    case 'month':
      return range(new Date(t0.getFullYear(), t0.getMonth(), 1), new Date(t0.getFullYear(), t0.getMonth() + 1, 0));
    case 'nextmonth':
      return range(new Date(t0.getFullYear(), t0.getMonth() + 1, 1), new Date(t0.getFullYear(), t0.getMonth() + 2, 0));
    case 'lastmonth':
      return range(new Date(t0.getFullYear(), t0.getMonth() - 1, 1), new Date(t0.getFullYear(), t0.getMonth(), 0));
    case 'thisyear':
    case 'year':
      return range(new Date(t0.getFullYear(), 0, 1), new Date(t0.getFullYear(), 11, 31));
    case 'nextyear':
      return range(new Date(t0.getFullYear() + 1, 0, 1), new Date(t0.getFullYear() + 1, 11, 31));
    case 'lastyear':
      return range(new Date(t0.getFullYear() - 1, 0, 1), new Date(t0.getFullYear() - 1, 11, 31));
    case 'weekend': {
      const sat = addDays(t0, (6 - t0.getDay() + 7) % 7);
      return range(sat, addDays(sat, 1));
    }
  }

  // quarters: q1, "2024 q4", "q2 2025"
  m = /^(?:(\d{4}) )?q([1-4])(?: (\d{4}))?$/.exec(s);
  if (m) {
    const y = Number(m[1] ?? m[3] ?? t0.getFullYear());
    const q = Number(m[2]) - 1;
    return range(new Date(y, q * 3, 1), new Date(y, q * 3 + 3, 0));
  }
  // week N [of YYYY]
  m = /^week (\d{1,2})(?: of (\d{4}))?$/.exec(s);
  if (m) return isoWeek(Number(m[2] ?? t0.getFullYear()), Number(m[1]), weekStart);

  // relative: in 3 days, 3 days ago, 2 weeks from now, last 3 months, next 4 weeks, 5 days
  m = /^(?:in )?(\d+) (day|week|month|year)s?(?: (ago|from now))?$/.exec(s);
  if (m) {
    const n = Number(m[1]) * (m[3] === 'ago' ? -1 : 1);
    const unit = m[2];
    if (unit === 'day') return day(addDays(t0, n));
    if (unit === 'week') {
      const a = addDays(weekStartOf(t0, weekStart), n * 7);
      return range(a, addDays(a, 6));
    }
    if (unit === 'month') return range(new Date(t0.getFullYear(), t0.getMonth() + n, 1), new Date(t0.getFullYear(), t0.getMonth() + n + 1, 0));
    return range(new Date(t0.getFullYear() + n, 0, 1), new Date(t0.getFullYear() + n, 11, 31));
  }
  m = /^(last|next) (\d+) (day|week|month)s?$/.exec(s);
  if (m) {
    const n = Number(m[2]);
    if (m[3] === 'day') return m[1] === 'next' ? range(addDays(t0, 1), addDays(t0, n)) : range(addDays(t0, -n), addDays(t0, -1));
    if (m[3] === 'week') {
      const ws = weekStartOf(t0, weekStart);
      return m[1] === 'next' ? range(addDays(ws, 7), addDays(ws, 7 * (n + 1) - 1)) : range(addDays(ws, -7 * n), addDays(ws, -1));
    }
    return m[1] === 'next'
      ? range(new Date(t0.getFullYear(), t0.getMonth() + 1, 1), new Date(t0.getFullYear(), t0.getMonth() + n + 1, 0))
      : range(new Date(t0.getFullYear(), t0.getMonth() - n, 1), new Date(t0.getFullYear(), t0.getMonth(), 0));
  }

  // weekdays: monday, next monday, last friday, -tuesday, this friday
  m = /^(next |last |this |-)?([a-z]+)$/.exec(s);
  if (m && dayIndex(m[2]) >= 0) {
    const di = dayIndex(m[2]);
    const mod = m[1]?.trim();
    let diff = (di - t0.getDay() + 7) % 7;
    if (mod === 'last' || mod === '-') {
      diff = -((t0.getDay() - di + 7) % 7 || 7);
    } else if (mod === 'next') {
      if (diff === 0) diff = 7;
      else {
        // "next monday" = monday of next week when it's not this week's remaining days
        const ws = weekStartOf(t0, weekStart);
        const target = addDays(ws, 7 + ((di - weekStart + 7) % 7));
        return day(target);
      }
    }
    return day(addDays(t0, diff));
  }

  // months: march, "june 2026", "next month" handled above
  m = /^([a-z]+)(?: (\d{4}))?$/.exec(s);
  if (m && monthIndex(m[1]) >= 0) {
    const mi = monthIndex(m[1]);
    let y = m[2] ? Number(m[2]) : t0.getFullYear();
    if (!m[2] && mi <= t0.getMonth()) y++;
    return range(new Date(y, mi, 1), new Date(y, mi + 1, 0));
  }

  // days of month: "aug 13", "13 aug", "aug 13 2026", "jan1st", "9th", "2nd of may 2025", "oct 9 2026 3:21 pm" handled by time split
  const ord = '(\\d{1,2})(?:st|nd|rd|th)?';
  m = new RegExp(`^([a-z]+) ?${ord},?(?: (\\d{4}))?$`).exec(s);
  if (m && monthIndex(m[1]) >= 0) return dayOfMonth(monthIndex(m[1]), Number(m[2]), m[3], t0);
  m = new RegExp(`^${ord}(?: of)? ([a-z]+)(?: (\\d{4}))?$`).exec(s);
  if (m && monthIndex(m[2]) >= 0) return dayOfMonth(monthIndex(m[2]), Number(m[1]), m[3], t0);
  m = /^(\d{1,2})(st|nd|rd|th)$/.exec(s);
  if (m) {
    const d = Number(m[1]);
    let candidate = new Date(t0.getFullYear(), t0.getMonth(), d);
    if (candidate < t0) candidate = new Date(t0.getFullYear(), t0.getMonth() + 1, d);
    return day(candidate);
  }
  return null;
}

function dayOfMonth(mi: number, d: number, year: string | undefined, t0: Date): DateRange | null {
  if (d < 1 || d > 31) return null;
  let y = year ? Number(year) : t0.getFullYear();
  let candidate = new Date(y, mi, d);
  if (!year && candidate < t0) candidate = new Date(++y, mi, d);
  return day(candidate);
}

export function formatDate(isoDate: string, opts: { relative?: boolean; weekday?: boolean } = {}) {
  const d = fromIso(isoDate);
  if (opts.relative !== false) {
    const t = today();
    const diff = Math.round((d.getTime() - t.getTime()) / 86400000);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
  }
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', {
    weekday: opts.weekday ? 'short' : undefined,
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
  });
}

/** How far a day is from today, in words: "today", "tomorrow", "in 9 days", "3 weeks ago". Exact in days for
    a fortnight either way, then rounded to weeks, months and years. */
export function relativeDay(isoDate: string, now = new Date()) {
  const n = Math.round((fromIso(isoDate).getTime() - today(now).getTime()) / 86400000);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  const a = Math.abs(n);
  const [count, unit] = a < 14 ? [a, 'day'] : a < 60 ? [Math.round(a / 7), 'week'] : a < 365 ? [Math.round(a / 30.44), 'month'] : [Math.round(a / 365.25), 'year'];
  const words = `${count} ${unit}${count === 1 ? '' : 's'}`;
  return n > 0 ? `in ${words}` : `${words} ago`;
}

/** The day and the time in a stored date: a property's "2026-11-19T15:00", a line's "@2026-11-19T9:30", or a
    day alone. The time comes back as HH:MM; null when the value isn't a date. */
export function splitDateValue(value: string | null | undefined): { date: string; time: string | null } | null {
  const m = /^@?(\d{4}-\d{2}-\d{2})(?:T(\d{1,2}):(\d{2}))?/.exec(value ?? '');
  if (!m) return null;
  return { date: m[1], time: m[2] && Number(m[2]) < 24 && Number(m[3]) < 60 ? `${pad(Number(m[2]))}:${m[3]}` : null };
}

export function journalTitle(isoDate: string) {
  const d = fromIso(isoDate);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
