// When a background agent runs, written the way people say it: "weekdays at 9:00", "every monday and
// thursday at 8am", "daily at 18:30", "every 2 hours". Times are wall-clock times in the agent's IANA
// timezone, so a 9:00 run stays at 9:00 across daylight-saving changes.

export type ScheduleSpec =
  | { kind: 'weekly'; /** 0 = Sunday … 6 = Saturday */ days: number[]; /** minutes after local midnight */ minute: number }
  | { kind: 'interval'; minutes: number };

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayIndex(word: string): number {
  const w = word.toLowerCase();
  return DAY_NAMES.findIndex((d) => d === w || d.slice(0, 3) === w || (w.length >= 3 && d.startsWith(w)));
}

function parseTime(text: string): number | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.toLowerCase();
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap === 'pm' && h !== 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
  }
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function parseSchedule(input: string | null | undefined): ScheduleSpec | null {
  const text = (input ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return null;
  let m = /^every (\d+)? ?(minute|minutes|min|mins|hour|hours|hr|hrs)$/.exec(text);
  if (m) {
    const n = Number(m[1] ?? 1);
    const minutes = m[2].startsWith('h') ? n * 60 : n;
    return minutes >= 5 ? { kind: 'interval', minutes } : null; // no tighter than every 5 minutes
  }
  if (text === 'hourly') return { kind: 'interval', minutes: 60 };
  m = /^(.*?)\s*(?:at|@)\s*(.+)$/.exec(text);
  const daysPart = (m ? m[1] : text).replace(/^every\s*/, '').trim();
  const minute = m ? parseTime(m[2]) : 9 * 60;
  if (minute === null) return null;
  let days: number[];
  if (!daysPart || daysPart === 'day' || daysPart === 'daily' || daysPart === 'every day') days = [0, 1, 2, 3, 4, 5, 6];
  else if (daysPart === 'weekday' || daysPart === 'weekdays') days = [1, 2, 3, 4, 5];
  else if (daysPart === 'weekend' || daysPart === 'weekends') days = [0, 6];
  else {
    const words = daysPart.split(/\s*(?:,|and|&)\s*|\s+/).filter(Boolean).map((w) => w.replace(/s$/, ''));
    days = words.map(dayIndex);
    if (!days.length || days.some((d) => d < 0)) return null;
  }
  return { kind: 'weekly', days: [...new Set(days)].sort(), minute };
}

export function describeSchedule(spec: ScheduleSpec): string {
  if (spec.kind === 'interval') return spec.minutes % 60 === 0 ? `every ${spec.minutes / 60 === 1 ? 'hour' : `${spec.minutes / 60} hours`}` : `every ${spec.minutes} minutes`;
  const hh = String(Math.floor(spec.minute / 60)).padStart(2, '0');
  const mm = String(spec.minute % 60).padStart(2, '0');
  const d = spec.days.join(',');
  const days = d === '0,1,2,3,4,5,6' ? 'every day' : d === '1,2,3,4,5' ? 'weekdays' : d === '0,6' ? 'weekends' : spec.days.map((x) => DAY_SHORT[x]).join(', ');
  return `${days} at ${hh}:${mm}`;
}

/** wall-clock parts of an instant in a timezone */
function localParts(at: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute), wd: DAY_SHORT.indexOf(p.weekday) };
}

/** the instant a wall-clock time happens in `tz` (the later one when the clock goes back, the first valid minute when it jumps forward) */
function zonedTime(y: number, mo: number, d: number, minute: number, tz: string): number {
  const wall = Date.UTC(y, mo - 1, d, Math.floor(minute / 60), minute % 60);
  // offset = wall-clock-in-tz minus UTC, sampled around the target; two passes settle DST edges
  let t = wall;
  for (let i = 0; i < 2; i++) {
    const p = localParts(t, tz);
    const asWall = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    t = wall - (asWall - t);
  }
  return t;
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** the first run strictly after `after` (epoch ms) */
export function nextRun(spec: ScheduleSpec, tz: string, after: number): number {
  const zone = isTimeZone(tz) ? tz : 'UTC';
  if (spec.kind === 'interval') {
    const step = spec.minutes * 60_000;
    return Math.floor(after / step) * step + step;
  }
  const today = localParts(after, zone);
  for (let i = 0; i < 8; i++) {
    const base = new Date(Date.UTC(today.y, today.mo - 1, today.d + i));
    const wd = base.getUTCDay();
    if (!spec.days.includes(wd)) continue;
    const t = zonedTime(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), spec.minute, zone);
    if (t > after) return t;
  }
  return after + 7 * 864e5; // unreachable for a valid spec
}
