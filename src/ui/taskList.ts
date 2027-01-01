// What the Tasks overview remembers and how it lays out its groups, kept apart from React so it can be tested.
import { allThreads, readAs, type Thread } from '../../shared/comments';
import { sourceFilter } from '../../shared/query';
import type { Workspace } from '../../shared/workspace';
import { stableOrder } from './stableOrder';

export type Tab = 'today' | 'upcoming' | 'open' | 'done';
export type Who = 'me' | 'meun' | 'un' | 'any';
export type Group = 'due' | 'page' | 'flag' | 'person';

/** How a person last left the Tasks overview on this device: the slice they look at and how it's grouped,
    and which groups they folded (per tab and grouping, as `tab/group/name`). Not synced: a phone and a
    desktop are often used for different things. */
export interface TasksPrefs {
  tab: Tab;
  who: Who;
  /** a task status, or 'any' */
  flag: string;
  /** a collection id, or 'any' */
  coll: string;
  group: Group;
  refine: string;
  folded: string[];
}

/** Open handoffs have no flag or due date. Keep them separate from task lines,
 * with Who applied to the assignment and Refine applied to the discussion and its source. */
export function assignedComments(ws: Workspace, me: string, { tab, who, flag, coll, refine }: Pick<TasksPrefs, 'tab' | 'who' | 'flag' | 'coll' | 'refine'>) {
  const mine: Thread[] = [];
  const others: Thread[] = [];
  if ((tab === 'today' || tab === 'open') && who !== 'un' && flag === 'any') {
    const matches = sourceFilter(refine, { store: ws.store, members: ws.members, me });
    for (const t of allThreads(ws.store, 'open', c => who === 'any' ? !!c.assignee : c.assignee === me)) {
      const id = t.start.assignee;
      const page = ws.store.page(t.pageId)!;
      if (coll !== 'any' && coll !== page.collectionId) continue;
      const collection = ws.store.collection(page.collectionId);
      if (!collection || collection.kind === 'dynamic') continue;
      const extra = refine ? [ws.pageTitle(page), ...[t.start, ...t.replies].map(c => readAs(c.text))].join(' ') : '';
      if (matches(page, t.block, extra)) (id === me ? mine : others).push(t);
    }
  }
  return { mine, others };
}

export const DEFAULT_PREFS: TasksPrefs = { tab: 'today', who: 'any', flag: 'any', coll: 'any', group: 'due', refine: '', folded: [] };

const TABS: Tab[] = ['today', 'upcoming', 'open', 'done'];
const WHOS: Who[] = ['me', 'meun', 'un', 'any'];
const GROUPS: Group[] = ['due', 'page', 'flag', 'person'];

/** saved prefs as far as they still make sense: anything missing, malformed or from an older build falls back
    to the default, field by field */
export function readPrefs(raw: string | null): TasksPrefs {
  let v: Partial<Record<keyof TasksPrefs, unknown>> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) v = parsed;
  } catch {
    // a damaged entry is the same as none
  }
  const pick = <T extends string>(x: unknown, ok: readonly T[], d: T): T => (ok.includes(x as T) ? (x as T) : d);
  const str = (x: unknown, d: string) => (typeof x === 'string' ? x : d);
  return {
    tab: pick(v.tab, TABS, DEFAULT_PREFS.tab),
    who: pick(v.who, WHOS, DEFAULT_PREFS.who),
    flag: str(v.flag, DEFAULT_PREFS.flag),
    coll: str(v.coll, DEFAULT_PREFS.coll),
    group: pick(v.group, GROUPS, DEFAULT_PREFS.group),
    refine: str(v.refine, DEFAULT_PREFS.refine),
    folded: Array.isArray(v.folded) ? v.folded.filter((x): x is string => typeof x === 'string') : [],
  };
}

export const foldKey = (tab: Tab, group: Group, name: string) => `${tab}/${group}/${name}`;

/** A task list's order and grouping as it was ranked when the view opened (or its query or grouping changed).
    After that it holds still, like every live result list (see stableOrder): a task you tick, reschedule or
    reflag keeps its place and its group, a task that stops matching stays until the view changes, and one
    that starts matching goes first in its group. */
export interface HeldList {
  reset: string;
  order: string[];
  groupOf: Map<string, string>;
}

/** `ranked`: every matching task's id and the group it belongs in now, in the order a fresh view shows them */
export function holdList(prev: HeldList | null, reset: string, ranked: readonly (readonly [string, string])[], keep: (id: string) => boolean): HeldList {
  if (!prev || prev.reset !== reset) return { reset, order: ranked.map(([id]) => id), groupOf: new Map(ranked) };
  const order = stableOrder(
    prev.order,
    ranked.map(([id]) => id),
    keep,
  );
  const now = new Map(ranked);
  const groupOf = new Map(order.map((id) => [id, prev.groupOf.get(id) ?? now.get(id)!]));
  const same = order.length === prev.order.length && order.every((id, i) => id === prev.order[i]) && order.every((id) => groupOf.get(id) === prev.groupOf.get(id));
  return same ? prev : { reset, order, groupOf };
}

/** the held list cut into its groups, in `names` order when given (names it doesn't list go last, by name),
    otherwise by name */
export function groupsOf(list: HeldList, names: readonly string[] | null): [string, string[]][] {
  const m = new Map<string, string[]>();
  for (const id of list.order) {
    const g = list.groupOf.get(id)!;
    const ids = m.get(g);
    if (ids) ids.push(id);
    else m.set(g, [id]);
  }
  const at = (g: string) => {
    const i = names ? names.indexOf(g) : -1;
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...m.entries()].sort((a, b) => at(a[0]) - at(b[0]) || a[0].localeCompare(b[0]));
}

/** how many rows a group shows before it offers more */
export const GROUP_STEP = 25;

/** What a capped group offers under its rows: the next step, and everything, when there's more than a step
    left; just the rest when it's a step or less. */
export function moreOptions(shown: number, total: number): { next: number; all: number | null } | null {
  const left = total - shown;
  if (left <= 0) return null;
  return left > GROUP_STEP ? { next: GROUP_STEP, all: total } : { next: left, all: null };
}
