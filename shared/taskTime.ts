import type { Block, TaskStatus } from './types';

/** a task is closed once it's done or canceled */
export const isClosed = (s: TaskStatus | null | undefined) => s === 'done' || s === 'canceled';

type Timed = Pick<Block, 'type' | 'status' | 'closedAt' | 'timeLog'>;

/**
 * The timing fields a status change implies, written in the same op as the status so they merge and undo
 * together: when the task was closed, and the stretches it spent in progress. Only changes we see happen
 * are timed; a task created or pasted as done has no close time.
 */
export function statusTiming(prev: Timed, next: TaskStatus | null, now: number): Partial<Pick<Block, 'closedAt' | 'timeLog'>> {
  const from = prev.type === 'task' ? (prev.status ?? 'todo') : null;
  if (from === next) return {};
  const out: Partial<Pick<Block, 'closedAt' | 'timeLog'>> = {};
  if (isClosed(next) && !isClosed(from)) out.closedAt = now;
  else if (!isClosed(next) && prev.closedAt) out.closedAt = null;
  const log = prev.timeLog ?? [];
  const open = log.length > 0 && log[log.length - 1][1] === null;
  if (next !== 'inprogress' && open) out.timeLog = [...log.slice(0, -1), [log[log.length - 1][0], now]];
  if (next === 'inprogress' && !open) out.timeLog = [...log, [now, null]];
  return out;
}

/** time spent in progress, counting a stretch that's still going up to `now` */
export function timeSpent(log: Block['timeLog'], now: number): number {
  return (log ?? []).reduce((sum, [start, end]) => sum + Math.max(0, (end ?? now) - start), 0);
}

export function formatDuration(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'under a minute';
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

const when = (ts: number) => new Date(ts).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** the hover line for a task's checkbox: when it closed or started, and how long it spent in progress */
export function taskTimeSummary(b: Timed, label: string, now: number): string {
  const parts = [label];
  const log = b.timeLog ?? [];
  const spent = timeSpent(log, now);
  const open = log.length > 0 && log[log.length - 1][1] === null;
  if (isClosed(b.status) && b.closedAt) parts.push(when(b.closedAt));
  if (open) parts.push(`since ${when(log[log.length - 1][0])}`, `${formatDuration(spent)} so far`);
  else if (log.length) parts.push(`${formatDuration(spent)} in progress${isClosed(b.status) ? '' : ' so far'}`);
  return parts.join(' · ');
}
