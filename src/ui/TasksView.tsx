import { storageNamespace } from '../../shared/identity';
// The Tasks overview: every task in the workspace, as real editable lines, sliced by when they are due,
// who they belong to and what kind of attention they need.
import { memo, useMemo, useRef, useState } from 'react';
import { useDebouncedValue } from '@tanstack/react-pacer';
import type { Block, TaskStatus } from '../../shared/types';
import { TASK_FLAGS, flagByStatus } from '../../shared/types';
import { addDays, iso, today, todayIso, parseDate } from '../../shared/dates';
import { app } from '../client/app';
import { crumbLabel, displayText } from './outliner/tokens';
import { useData, useObservable } from '../client/observable';
import { Outliner } from './outliner/Outliner';
import { InlineContext } from './outliner/Inline';
import { openDatePicker } from './DatePicker';
import { setBlockDate, firstDateToken, scheduleToday } from './outliner/commands';
import { isExample, todayQuery, useToday } from './dayPlan';
import { PlanButton } from './PlanButton';
import { openMenu } from './Menu';
import { cx, MOD } from './util';
import { Chevron, Collapse } from './Disclosure';
import { QueryInput } from './QueryInput';
import { readAs, setResolved, threadCellName, type Thread } from '../../shared/comments';
import { author } from './comments/state';
import { pageTitle, pageIcon, openLine, openThread } from './actions';
import { assignedComments, DEFAULT_PREFS, GROUP_STEP, foldKey, groupsOf, holdList, moreOptions, readPrefs, type Group, type HeldList, type Tab, type TasksPrefs, type Who } from './taskList';

const TABS: [Tab, string, string][] = [
  ['today', 'Today', 'ti-sun'],
  ['upcoming', 'Upcoming', 'ti-calendar-week'],
  ['open', 'All open', 'ti-list-check'],
  ['done', 'Done', 'ti-circle-check'],
];

function dueOf(b: Block): string | null {
  const ds = app.store.refsOf(b.id)?.dates ?? [];
  return ds.length ? [...ds].sort()[0] : null;
}

/** when a task was done; tasks done before that was recorded fall back to their last edit */
const closedOf = (b: Block) => b.closedAt ?? b.updatedAt;

const BUCKETS = ['Overdue', 'Today', 'Tomorrow', 'This week', 'Next week', 'Later', 'No date'];
const TODAY_BUCKETS = ['Planned today', 'Today', 'Overdue', 'No date'];
function dueBucket(d: string | null): string {
  if (!d) return 'No date';
  const t = todayIso();
  if (d < t) return 'Overdue';
  if (d === t) return 'Today';
  if (d === iso(addDays(today(), 1))) return 'Tomorrow';
  const week = parseDate('this week')!;
  if (d <= week.to) return 'This week';
  const next = parseDate('next week')!;
  if (d <= next.to) return 'Next week';
  return 'Later';
}

/** The overview's tab, filters, grouping, Refine text and folded groups, as this device last left them in this
    workspace. Per device like the sidebar's folds, and not synced. */
function useTasksPrefs() {
  const key = `${storageNamespace}.tasks.` + (app.workspaceId ?? '');
  const [prefs, setPrefs] = useState<TasksPrefs>(() => {
    try {
      return readPrefs(localStorage.getItem(key));
    } catch {
      return DEFAULT_PREFS;
    }
  });
  const update = (p: Partial<TasksPrefs>) =>
    setPrefs((cur) => {
      const n = { ...cur, ...p };
      try {
        localStorage.setItem(key, JSON.stringify(n));
      } catch {
        // storage full or blocked: the view still works, it just won't be remembered
      }
      return n;
    });
  return [prefs, update] as const;
}

function AssignedComments({ threads, mine = false }: { threads: Thread[]; mine?: boolean }) {
  const readOnly = useObservable(app.readOnly);
  const [open, setOpen] = useState(mine);
  const [shown, setShown] = useState(GROUP_STEP);
  if (!threads.length) return null;
  return (
    <section className="task-group">
      <button className="task-group-head task-comment-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <i className="ti ti-message-circle" aria-hidden="true" />
        {mine ? 'Comments assigned to me' : 'Comments assigned to others'}
        <span className="n">{threads.length}</span>
        <Chevron open={open} />
      </button>
      <Collapse open={open}>
        {threads.slice(0, shown).map(t => {
          const comment = t.replies.at(-1) ?? t.start;
          const source = pageTitle(app.store.page(t.pageId));
          const text = readAs(comment.text);
          return (
            <div key={t.id} className="task-item task-comment">
              {!readOnly && <input type="checkbox" aria-label={`Resolve comment: ${text}`} checked={false} onChange={() => setResolved(app.ws, t.id, true)} />}
              <button className="bare-btn" onClick={() => openThread(t)} title={`Open thread in ${source}`}>
                <span className="task-comment-text">{text}</span>
                <span className="task-comment-context">
                  {author(comment.createdBy).name}{!mine && ` → ${author(t.start.assignee!).name}`} · {source}
                  {t.block && <> · {threadCellName(t, displayText) ?? crumbLabel(t.block.text, 80)}</>}
                </span>
                <i className="ti ti-arrow-up-right" aria-hidden="true" />
              </button>
            </div>
          );
        })}
        {shown < threads.length && <button className="task-more-btn" onClick={() => setShown(shown + GROUP_STEP)}>Show more comments</button>}
      </Collapse>
    </section>
  );
}

export function TasksView({ panelId }: { panelId: string }) {
  const [prefs, setPrefs] = useTasksPrefs();
  const { tab, who, group, refine } = prefs;
  const collections = app.store.liveCollections().filter((c) => c.kind !== 'dynamic');
  // a remembered collection or flag that no longer exists means "any"
  const coll = collections.some((c) => c.id === prefs.coll) ? prefs.coll : 'any';
  const flag = (TASK_FLAGS.some((f) => f.status === prefs.flag && f.status !== 'done' && f.status !== 'canceled') ? prefs.flag : 'any') as TaskStatus | 'any';
  // Completed tasks all share `status: 'done'`, so open-task flag filters/grouping never apply on the Done tab.
  const activeFlag: TaskStatus | 'any' = tab === 'done' ? 'any' : flag;
  const activeGroup: Group = tab === 'done' && group === 'flag' ? 'due' : group;
  const [refineQ] = useDebouncedValue(refine, { wait: 120 });
  const refineRef = useRef<HTMLInputElement>(null);
  const me = useObservable(app.sync, (s) => s.you?.id) ?? app.me.id;

  const day = useToday();
  const journalId = useData(app.store, () => app.store.journalPage(day, me)?.id, [day, me]);
  const { todayQ, vars } = todayQuery(day, journalId);
  const readOnly = useObservable(app.readOnly);

  const query = useMemo(() => {
    const parts: string[] = [];
    parts.push(tab === 'today' ? todayQ : tab === 'done' ? '@done' : '@todo not @canceled');
    if (tab === 'upcoming') parts.push('@due > today');
    if (who === 'me') parts.push('@me');
    else if (who === 'un') parts.push('@unassigned');
    else if (who === 'meun') parts.push('(@me or @unassigned)');
    if (activeFlag !== 'any') parts.push('@' + flagByStatus(activeFlag).query);
    if (coll !== 'any') {
      const c = app.store.collection(coll);
      if (c) parts.push(`@collection="${c.name}"`);
    }
    if (refineQ.trim()) parts.push(`(${refineQ.trim()})`);
    return parts.join(' ');
  }, [tab, who, activeFlag, coll, refineQ, todayQ]);

  // Every match, uncut: the query looks at every line whatever the limit, so a limit only threw matches away
  // (the most recently edited were kept, not the soonest due). What's mounted is capped per group instead.
  const result = useData(app.store, () => app.ws.query(query, { limit: Infinity, vars: tab === 'today' ? vars : undefined }), [query, me, day, journalId]);
  const tasks = useMemo(() => {
    const bs = result.blocks.filter((b) => b.type === 'task' && !(tab === 'today' && isExample(b)));
    if (tab === 'done') return bs.sort((a, b) => closedOf(b) - closedOf(a));
    // ties by creation, not last edit, so editing a task doesn't move it
    return bs.sort((a, b) => (dueOf(a) ?? '9999').localeCompare(dueOf(b) ?? '9999') || b.createdAt - a.createdAt);
  }, [result, tab]);

  // Re-rank when a plan moves, even if the line still matches through a deadline. Editing or
  // ticking a line leaves the membership key alone and keeps the cursor in place.
  const plans = useData(app.store, () => tab === 'today' && journalId
    ? app.store.linkingBlocks({ scheduledOn: journalId }).map(b => b.id).sort().join(',') : '', [tab, journalId]);
  const reset = `${day}\n${query}\n${activeGroup}\n${me}`;
  const ranked = useMemo(() => {
    const keyOf = (b: Block): string => {
      switch (activeGroup) {
        case 'due':
          if (tab === 'today' && journalId && b.scheduled?.includes(journalId)) return 'Planned today';
          return tab === 'done' ? doneBucket(closedOf(b)) : dueBucket(dueOf(b));
        case 'page':
          return pageTitle(app.store.page(b.pageId));
        case 'flag':
          return flagByStatus(b.status).label;
        case 'person': {
          const ms = app.store.refsOf(b.id)?.mentions ?? [];
          return ms.length ? ms.map((h) => app.members().find((m) => m.handle === h)?.name ?? '@' + h).join(', ') : 'Unassigned';
        }
      }
    };
    return tasks.map((b) => [b.id, keyOf(b)] as const);
  }, [tasks, activeGroup, tab, journalId]);
  const version = useData(app.store, () => app.store.version, []);
  const members = useObservable(app.sync, s => s.members);
  const comments = useMemo(() => result.error ? { mine: [], others: [] } :
    assignedComments(app.ws, me, { tab, who, flag: activeFlag, coll, refine: refineQ.trim() }),
    [version, members, me, tab, who, activeFlag, coll, refineQ, result.error]);
  const commentCount = comments.mine.length + comments.others.length;
  const held = useRef<HeldList | null>(null);
  const list = useMemo(() => (held.current = holdList(held.current, `${reset}\n${plans}`, ranked, (id) => !!app.store.block(id))), [ranked, reset, plans]);
  const groups = useMemo(() => {
    const order = activeGroup === 'due' ? (tab === 'done' ? DONE_BUCKETS : tab === 'today' ? TODAY_BUCKETS : BUCKETS) : activeGroup === 'flag' ? TASK_FLAGS.map((f) => f.label) : null;
    return groupsOf(list, order);
  }, [list, activeGroup, tab]);

  // How many rows each group shows, and how many groups the list shows (grouped by page or person there can
  // be hundreds of one or two tasks each), until the view changes. Nothing past that is mounted.
  const [more, setMore] = useState<{ reset: string; shown: Record<string, number>; groups: number }>({ reset, shown: {}, groups: GROUP_STEP });
  const cur = more.reset === reset ? more : { reset, shown: {}, groups: GROUP_STEP };
  const shownIn = (g: string) => cur.shown[g] ?? GROUP_STEP;
  const showIn = (g: string, n: number) => setMore({ ...cur, shown: { ...cur.shown, [g]: n } });
  const groupsShown = Math.min(cur.groups, groups.length);
  const moreGroups = moreOptions(groupsShown, groups.length);
  const groupNoun = { due: 'groups', page: 'pages', flag: 'flags', person: 'people' }[activeGroup];
  const folded = useMemo(() => new Set(prefs.folded), [prefs.folded]);
  const toggleFold = (g: string) => {
    const k = foldKey(tab, activeGroup, g);
    setPrefs({ folded: folded.has(k) ? prefs.folded.filter((x) => x !== k) : [...prefs.folded, k] });
  };

  const counts = useData(
    app.store,
    () => ({
      overdue: app.ws.query('@todo not @canceled @overdue', { limit: Infinity }).blocks.filter((b) => !isExample(b)).length,
      today: app.ws.query(todayQ, { limit: Infinity, vars }).blocks.filter((b) => !isExample(b)).length,
    }),
    [todayQ, journalId, me],
  );

  return (
    <div className="page wide tasks-page">
      <div className="page-title">Tasks</div>
      <div className="page-sub">
        {counts.today.toLocaleString()} for today{counts.overdue ? <> · <span style={{ color: 'var(--danger)' }}>{counts.overdue.toLocaleString()} overdue</span></> : null}
      </div>
      <div className="view-bar">
        {TABS.map(([t, label, icon]) => (
          <button type="button" key={t} aria-current={tab === t || undefined} className={cx('view-tab', tab === t && 'active')} onClick={() => setPrefs({ tab: t })}>
            <i className={'ti ' + icon} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div className="tasks-filters">
        <FilterButton label="Who" value={{ me: 'Me', meun: 'Me or unassigned', un: 'Unassigned', any: 'Anyone' }[who]} options={[['me', 'Me'], ['meun', 'Me or unassigned'], ['un', 'Unassigned'], ['any', 'Anyone']]} onPick={(v) => setPrefs({ who: v as Who })} />
        {tab !== 'done' && (
          <FilterButton label="Flag" value={flag === 'any' ? 'Any' : flagByStatus(flag).label} options={[['any', 'Any'], ...TASK_FLAGS.filter((f) => f.status !== 'done' && f.status !== 'canceled').map((f) => [f.status, f.label] as [string, string])]} onPick={(v) => setPrefs({ flag: v })} />
        )}
        <FilterButton label="In" value={coll === 'any' ? 'All collections' : (app.store.collection(coll)?.name ?? '?')} options={[['any', 'All collections'], ...collections.map((c) => [c.id, c.name] as [string, string])]} onPick={(v) => setPrefs({ coll: v })} />
        <FilterButton label="Group" value={{ due: tab === 'done' ? 'Completed' : 'Due date', page: 'Page', flag: 'Flag', person: 'Person' }[activeGroup]} options={tab === 'done' ? [['due', 'Completed'], ['page', 'Page'], ['person', 'Person']] : [['due', 'Due date'], ['page', 'Page'], ['flag', 'Flag'], ['person', 'Person']]} onPick={(v) => setPrefs({ group: v as Group })} />
        <div className="view-search-wrap small" style={{ flex: 1, minWidth: 180 }}>
          <i aria-hidden="true" className="ti ti-search" />
          <QueryInput className={cx('view-search', refine && 'clearable')} placeholder="Refine: words, #tag, @Projects…" value={refine} onChange={(v) => setPrefs({ refine: v })} inputRef={refineRef} />
          {refine && (
            <button
              className="view-search-clear ti ti-x"
              title="Clear"
              aria-label="Clear"
              onClick={() => {
                setPrefs({ refine: '' });
                refineRef.current?.focus();
              }}
            />
          )}
        </div>
        <span className="muted small">{result.error ? '' : `${tasks.length.toLocaleString()} task${tasks.length === 1 ? '' : 's'}`}{commentCount > 0 && ` · ${commentCount} comment${commentCount === 1 ? '' : 's'}`}</span>
      </div>
      <AssignedComments threads={comments.mine} mine />
      <AssignedComments threads={comments.others} />
      {!result.error && !groups.length && !commentCount && <div className="empty-state"><i aria-hidden="true" className="ti ti-mood-happy" style={{ fontSize: 28 }} /><div>{tab === 'today' ? 'Nothing due today.' : tab === 'done' ? 'No completed tasks yet.' : 'No tasks here.'}</div></div>}
      <InlineContext.Provider value={{ depth: 1 }}>
        {groups.slice(0, groupsShown).map(([g, ids]) => {
          const label = tab === 'today' && activeGroup === 'due' && g === 'Today' ? 'Due today' : g;
          const isFolded = folded.has(foldKey(tab, activeGroup, g));
          const shown = Math.min(shownIn(g), ids.length);
          const offer = isFolded ? null : moreOptions(shown, ids.length);
          return (
            <section key={g} className="task-group">
              <div className={cx('task-group-head', g === 'Overdue' && 'overdue')} onClick={() => toggleFold(g)}>
                <button className="task-group-toggle" aria-expanded={!isFolded} title={isFolded ? 'Show these tasks' : 'Hide these tasks'} onClick={(e) => (e.stopPropagation(), toggleFold(g))}>
                  {label} <span className="n">{ids.length.toLocaleString()}</span>
                  <Chevron open={!isFolded} />
                </button>
              </div>
              <Collapse open={!isFolded}>
                {ids.slice(0, shown).map((id) => {
                  const b = app.store.block(id);
                  return b ? <TaskRow key={id} b={b} v={version} planned={journalId && b.scheduled?.includes(journalId) ? day : undefined} readOnly={readOnly} panelId={panelId} showPage={group !== 'page'} /> : null;
                })}
              </Collapse>
              {offer && (
                <div className="task-more">
                  <button className="task-more-btn" onClick={() => showIn(g, shown + offer.next)}>
                    <i aria-hidden="true" className="ti ti-chevron-down" />
                    Show {offer.next} more
                  </button>
                  {offer.all && (
                    <button className="task-more-btn" onClick={() => showIn(g, Infinity)}>
                      Show all {offer.all.toLocaleString()}
                    </button>
                  )}
                </div>
              )}
            </section>
          );
        })}
        {moreGroups && (
          <div className="task-more task-more-groups">
            <button className="task-more-btn" onClick={() => setMore({ ...cur, groups: groupsShown + moreGroups.next })}>
              <i aria-hidden="true" className="ti ti-chevron-down" />
              Show {moreGroups.next} more {groupNoun}
            </button>
            {moreGroups.all && (
              <button className="task-more-btn" onClick={() => setMore({ ...cur, groups: Infinity })}>
                Show all {moreGroups.all.toLocaleString()} {groupNoun}
              </button>
            )}
          </div>
        )}
      </InlineContext.Provider>
    </div>
  );
}

const DONE_BUCKETS = ['Today', 'Yesterday', 'This week', 'Earlier'];
function doneBucket(ts: number) {
  const d = new Date(ts);
  const k = iso(d);
  if (k === todayIso()) return 'Today';
  if (k === iso(addDays(today(), -1))) return 'Yesterday';
  if (Date.now() - ts < 7 * 864e5) return 'This week';
  return 'Earlier';
}

/** A row draws from more of the store than its line (the page's title, the path, today's journal), so it
    renders again on every change to the store (`v`), but not while the view around it changes (typing in
    Refine, folding another group). */
const TaskRow = memo(function TaskRow({ b, panelId, showPage, planned, readOnly }: { planned?: string; readOnly: boolean; b: Block; v: number; panelId: string; showPage: boolean }) {
  const page = app.store.page(b.pageId);
  const path = app.store.ancestors(b.id).map((a) => crumbLabel(a.text, 28));
  const due = firstDateToken(b.text ?? '');
  return (
    <div className="task-item">
      <div className="task-line">
        <Outliner showTaskSource={false} pageId={b.pageId} only={[b.id]} instanceKey={`tasks:${panelId}:${b.id}`} />
        <div className="task-actions">
          {planned && (readOnly ? <span className="planned">Planned</span> : <PlanButton id={b.id} day={planned} />)}
          {!readOnly && (
            <>
              <button
                className="icon-btn"
                title={due ? 'Change date' : 'Set date'}
                aria-label={due ? 'Change date' : 'Set date'}
                onClick={(e) => openDatePicker({ anchor: e.currentTarget.getBoundingClientRect(), value: due?.slice(1), title: 'Due date', onPick: (d) => setBlockDate(b.id, due, d) })}
              >
                <i aria-hidden="true" className="ti ti-calendar-plus" />
              </button>
              {!planned && b.status !== 'done' && b.status !== 'canceled' && (
                <button className="icon-btn" title="Plan for today" aria-label="Plan for today" onClick={() => scheduleToday(b)}>
                  <i aria-hidden="true" className="ti ti-sun" />
                </button>
              )}
              <button
                className="icon-btn"
                title="Task status"
                aria-label="Task status"
                aria-haspopup="menu"
                onClick={(e) =>
                  openMenu(
                    e.currentTarget.getBoundingClientRect(),
                    TASK_FLAGS.map((f) => ({ id: f.status, label: f.label, icon: f.icon || 'ti-square', sub: `[${f.marker}]`, run: () => app.ws.setTaskStatus(b.id, f.status) })),
                    { target: e.currentTarget },
                  )
                }
              >
                <i aria-hidden="true" className="ti ti-flag" />
              </button>
            </>
          )}
          <button
            className="icon-btn"
            aria-label={`Show in ${pageTitle(page)}`}
            title={`Show in ${pageTitle(page)} (${MOD}-click to open aside)`}
            onClick={(e) => openLine(b.id, e)}
            onAuxClick={(e) => e.button === 1 && openLine(b.id, e)}
          >
            <i aria-hidden="true" className="ti ti-arrow-up-right" />
          </button>
        </div>
      </div>
      {showPage && page && (
        <div className="task-source" onClick={(e) => openLine(b.id, e)}>
          <i aria-hidden="true" className={'ti ' + pageIcon(page)} /> {pageTitle(page)}
          {/* the line's own date chip already says when it's due */}
          {path.length > 0 && <span className="muted"> › {path.join(' › ')}</span>}
        </div>
      )}
    </div>
  );
});

function FilterButton({ label, value, options, onPick }: { label: string; value: string; options: [string, string][]; onPick: (v: string) => void }) {
  return (
    <button
      className="btn small filter-btn"
      aria-haspopup="menu"
      onClick={(e) =>
        openMenu(
          e.currentTarget.getBoundingClientRect(),
          options.map(([v, l]) => ({ id: v, label: l, icon: l === value ? 'ti-check' : '', run: () => onPick(v) })),
          { target: e.currentTarget },
        )
      }
    >
      <span className="muted">{label}:</span> {value} <i aria-hidden="true" className="ti ti-chevron-down" />
    </button>
  );
}
