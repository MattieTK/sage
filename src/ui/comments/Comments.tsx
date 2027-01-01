// Comments beside a page. Threads sit in the page's right margin next to the lines they're about. The margin
// is open (cards), or collapsed to the strip of markers each line draws for itself (CommentMark in
// Outliner.tsx); it opens when someone asks to see threads, never by itself, so the page only moves when its
// reader moves it. Where a panel is too small for a margin (a phone), a line's threads open over the page in a
// popover or sheet. The same cards either way. docs/comments.md has the decisions.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Block, Comment, Page } from '../../../shared/types';
import type { CellAt } from '../../../shared/grid';
import { addReply, addThread, assignThread, editComment, gridOf, locate, removeComment, setResolved, threadCellName, threadOf, threadsOnPage, type Thread } from '../../../shared/comments';
import { cellName, findCell } from '../../../shared/cell-anchor';
import { app } from '../../client/app';
import { useData, useObservable } from '../../client/observable';
import { ModelText } from '../outliner/Inline';
import { focusBlock } from '../outliner/commands';
import { revealLine } from '../outliner/reveal';
import { tableControl } from '../outliner/tableControl';
import { typeaheadVisible } from '../outliner/active';
import { crumbLabel, displayText } from '../outliner/tokens';
import { openMenu, Popover, type MenuItem } from '../Menu';
import { cx, isMac, timeAgo } from '../util';
import { Composer } from './Composer';
import { Suggestion } from './Suggestion';
import { SelectionButton } from './SelectionButton';
import { paint, threadAtPoint, unpaint, type Tint } from './highlights';
import { assignmentChoices, author, cancelDraft, commentOnSelection, commentsUI, marginPref, openPageComments, prefKey, returnToCommentLine, roomFor, setActive, setMargin, tablePart, type Draft, type Room } from './state';

const DRAFT = '__draft';
const GAP = 8;
/** the margin's own header, above its cards */
const HEAD = 44;
/** how much of a card shows when the next one lies over it */
const PEEK = 36;

/** A page's threads, read so that it re-renders only when a comment on it, or a line one is on, changes. */
function usePageThreads(pageId: string, withResolved: boolean): Thread[] {
  const parts = useData(
    app.store,
    () => {
      const out: (Comment | Block)[] = [];
      for (const c of app.store.comments.values()) {
        if (c.deleted) continue;
        const start = c.threadId ? app.store.comments.get(c.threadId) : c;
        if (!start || start.deleted) continue;
        const b = start.blockId ? app.store.block(start.blockId) : undefined;
        if ((b?.pageId ?? (start.blockId ? null : start.pageId)) !== pageId) continue;
        out.push(c);
        if (b && !c.threadId) out.push(b);
      }
      return out;
    },
    [pageId],
  );
  return useMemo(() => {
    const out: Thread[] = [];
    for (const p of parts) {
      if (!('threadId' in p) || p.threadId) continue;
      if (!withResolved && p.resolvedAt) continue;
      const t = threadOf(app.store, p.id);
      if (t) out.push(t);
    }
    return out;
  }, [parts, withResolved]);
}

/** the row a thread sits beside: its line, or when that's folded away, the nearest line above it that shows */
function rowFor(key: string, blockId: string): HTMLElement | null {
  const find = (id: string) => [...document.querySelectorAll<HTMLElement>(`.row[data-id="${CSS.escape(id)}"]`)].find((r) => r.dataset.key === key) ?? null;
  const own = find(blockId);
  if (own) return own;
  for (const a of app.store.ancestors(blockId).reverse()) {
    const el = find(a.id);
    if (el) return el;
  }
  return null;
}

export function PageComments({ page, outlineKey }: { page: Page; outlineKey: string }) {
  const ui = useObservable(commentsUI);
  const withResolved = ui.resolved.includes(page.id);
  const threads = usePageThreads(page.id, withResolved);
  const counts = useData(app.store, () => `${threadsOnPage(app.store, page.id, 'open').length}|${threadsOnPage(app.store, page.id, 'resolved').length}`, [page.id]);
  const [openCount, resolvedCount] = counts.split('|').map(Number);
  const draft = ui.draft && ui.draft.key === outlineKey ? ui.draft : null;
  const root = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [tops, setTops] = useState<Record<string, number>>({});
  const cards = useRef(new Map<string, HTMLElement>());

  // how much room the panel has for a margin
  useLayoutEffect(() => {
    const scroller = root.current?.closest<HTMLElement>('.panel-scroll');
    if (!scroller) return;
    const measure = () => setRoom(roomFor(scroller.clientWidth));
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    measure();
    return () => ro.disconnect();
  }, []);

  // The margin starts as this device last left it for this much room, on a page that has threads. After
  // that only the reader opens or closes it: a thread arriving from someone else shows as a marker.
  const had = useRef(openCount > 0);
  useLayoutEffect(() => {
    if (room === null) return;
    setMargin(outlineKey, room !== 'tight' && marginPref()[prefKey(room)] && had.current);
  }, [room, outlineKey]);
  useEffect(
    () => () => {
      const { [outlineKey]: _gone, ...rest } = commentsUI.get().open;
      commentsUI.update({ open: rest });
    },
    [outlineKey],
  );
  const open = !!ui.open[outlineKey] && room !== null && room !== 'tight';

  // ---- the words threads are about, tinted ----
  const tints = useMemo<Tint[]>(() => {
    const out: Tint[] = [];
    for (const t of threads) if (t.block && t.open) out.push({ thread: t.id, key: outlineKey, blockId: t.block.id, text: t.subject, cell: t.anchor.cell, a: t.anchor.a, b: t.anchor.b, active: ui.active === t.id });
    if (draft?.blockId) out.push(draftTint(draft, outlineKey));
    return out;
  }, [threads, draft, ui.active, outlineKey]);

  // ---- where each card sits: beside its line; the one in focus exactly there, the others stacked around it ----
  const items = useMemo(() => {
    const out: { id: string; blockId: string | null; at: number }[] = threads.map((t) => ({ id: t.id, blockId: t.block?.id ?? null, at: t.start.createdAt }));
    if (draft) out.push({ id: DRAFT, blockId: draft.blockId, at: Infinity });
    return out;
  }, [threads, draft]);
  const focusId = draft ? DRAFT : ui.active;

  const place = useCallback(() => {
    const pageEl = root.current?.parentElement;
    if (!pageEl || !open) return;
    const base = pageEl.getBoundingClientRect().top;
    const head = pageEl.querySelector('.page-title, .zoom-crumbs')?.getBoundingClientRect().top ?? base;
    const list = items
      .map((it) => {
        const line = it.blockId ? rowFor(outlineKey, it.blockId) : null;
        // beside its own row of a table, unless the table is folded away
        const at = line?.dataset.id === it.blockId ? cellAtNow(it.id === DRAFT ? commentsUI.get().draft : threadOf(app.store, it.id)?.start) : null;
        const row = (at && tablePart(outlineKey, it.blockId!, at)) || line;
        const want = Math.max(HEAD, (row ? row.getBoundingClientRect().top : head) - base);
        return { ...it, want, h: cards.current.get(it.id)?.offsetHeight ?? 0, y: 0, shown: !it.blockId || !!row };
      })
      .filter((x) => x.shown)
      .sort((a, b) => a.want - b.want || a.at - b.at);
    // The thread in focus sits exactly beside its line. Those above it stack upwards from there; when there
    // are more than fit between it and the margin's header, they overlap like a deck, each showing its first
    // lines, rather than pushing the one in focus away from its line.
    const i = list.findIndex((x) => x.id === focusId);
    if (i >= 0) {
      list[i].y = Math.max(list[i].want, HEAD + i * PEEK);
      for (let j = i - 1; j >= 0; j--) list[j].y = Math.max(HEAD + j * PEEK, Math.min(list[j].want, list[j + 1].y - GAP - list[j].h));
    }
    // below it (or with none in focus), each beside its line, moved down only as far as the one above needs
    for (let j = i + 1; j < list.length; j++) list[j].y = Math.max(list[j].want, j ? list[j - 1].y + list[j - 1].h + GAP : HEAD);
    list.forEach((x, n) => cards.current.get(x.id)?.style.setProperty('z-index', String(x.id === focusId ? list.length + 1 : n + 1)));
    const next: Record<string, number> = {};
    for (const x of list) next[x.id] = Math.round(x.y);
    setTops((prev) => (Object.keys(prev).length === Object.keys(next).length && Object.keys(next).every((k) => prev[k] === next[k]) ? prev : next));
  }, [items, focusId, outlineKey, open]);

  // Lines move for reasons no comment knows about (typing above, a fold, a row opening for editing, which
  // swaps its DOM), so the page is watched: one repaint and one placement per frame, whatever changed.
  const work = useRef({ place, tints });
  work.current = { place, tints };
  useLayoutEffect(() => {
    const pageEl = root.current?.parentElement;
    if (!pageEl) return;
    const owner = outlineKey;
    let frame = 0;
    const run = () => {
      frame = 0;
      paint(owner, work.current.tints);
      work.current.place();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    const mo = new MutationObserver((ms) => {
      if (ms.some((m) => !(m.target instanceof Element ? m.target : m.target.parentElement)?.closest('.crail'))) schedule();
    });
    mo.observe(pageEl, { childList: true, subtree: true, characterData: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(pageEl);
    schedulers.set(owner, schedule);
    return () => {
      mo.disconnect();
      ro.disconnect();
      schedulers.delete(owner);
      if (frame) cancelAnimationFrame(frame);
      unpaint(owner);
    };
  }, [outlineKey]);
  useLayoutEffect(() => {
    paint(outlineKey, tints);
    place();
  });

  // A press in commented words brings their thread forward; a press anywhere else on the page lets go of it.
  // Where the press lands is read when it begins and acted on when it ends: a click on a line opens its
  // editor on mouseup, which replaces the line's DOM (and the ranges over it) before any click event arrives.
  useEffect(() => {
    const pageEl = root.current?.parentElement;
    if (!pageEl) return;
    let pressed: { hit: string | null; x: number; y: number } | null = null;
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      pressed = e.button !== 0 || t.closest('.crail, .cmark, .cell-mark, .table-mark') ? null : { hit: threadAtPoint(outlineKey, e.clientX, e.clientY) ?? t.closest('td, th')?.querySelector<HTMLElement>('.cell-mark')?.dataset.thread ?? null, x: e.clientX, y: e.clientY };
    };
    const up = (e: MouseEvent) => {
      const p = pressed;
      pressed = null;
      // a drag selects text; it isn't a click on a thread's words
      if (!p || Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 6) return;
      if (p.hit && p.hit !== DRAFT) commentsUI.update({ active: p.hit, focus: null });
      else if (commentsUI.get().active && threads.some((x) => x.id === commentsUI.get().active)) setActive(null);
    };
    pageEl.addEventListener('mousedown', down, true);
    pageEl.addEventListener('mouseup', up, true);
    return () => {
      pageEl.removeEventListener('mousedown', down, true);
      pageEl.removeEventListener('mouseup', up, true);
    };
  }, [outlineKey, threads]);

  const setCard = (id: string) => (el: HTMLElement | null) => {
    if (el) cards.current.set(id, el);
    else cards.current.delete(id);
  };
  const toggleResolved = () => commentsUI.update({ resolved: withResolved ? ui.resolved.filter((x) => x !== page.id) : [...ui.resolved, page.id] });
  const total = openCount + resolvedCount;

  return (
    <div ref={root} className={cx('crail', open && 'open', open && room === 'slim' && 'slim')} data-key={outlineKey} role={open ? 'complementary' : undefined} aria-label={open ? 'Comments' : undefined}>
      {!open && total > 0 && (
        <button
          className="crail-show"
          title={room === 'tight' ? 'Show this page’s comments' : 'Show comments beside the page'}
          aria-label={`Show comments: ${openCount} open${resolvedCount ? `, ${resolvedCount} resolved` : ''}`}
          onClick={() => openPageComments(outlineKey, page.id)}
        >
          <i aria-hidden="true" className="ti ti-messages" />
          {openCount > 0 && <span aria-hidden="true">{openCount}</span>}
        </button>
      )}
      {open && (
        <>
          <div className="crail-head">
            <span className="crail-title">
              Comments
              {openCount > 0 && <span className="n">{openCount}</span>}
            </span>
            {resolvedCount > 0 && (
              <button className="btn small ghost" aria-pressed={withResolved} onClick={toggleResolved}>
                {withResolved ? 'Hide resolved' : `${resolvedCount} resolved`}
              </button>
            )}
            <button className="icon-btn" title="Hide comments" aria-label="Hide comments" onClick={() => (setMargin(outlineKey, false, true), cancelDraft(), setActive(null))}>
              <i aria-hidden="true" className="ti ti-layout-sidebar-right-collapse" />
            </button>
          </div>
          {!items.length && <div className="crail-empty">{total ? 'No open comments on this page.' : 'No comments on this page yet. Select some words in a line and press Comment, or use the button at the end of a line. In a table, right-click a cell.'}</div>}
          {threads.map((t) => (
            <div key={t.id} ref={setCard(t.id)} className={cx('crail-slot', tops[t.id] === undefined && 'unplaced')} style={{ top: tops[t.id] ?? 0 }}>
              <ThreadCard thread={t} active={ui.active === t.id} outlineKey={outlineKey} />
            </div>
          ))}
          {draft && (
            <div key={DRAFT} ref={setCard(DRAFT)} className={cx('crail-slot', tops[DRAFT] === undefined && 'unplaced')} style={{ top: tops[DRAFT] ?? 0 }}>
              <DraftCard draft={draft} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** what a thread being started is about, tinted as the thread in focus */
function draftTint(draft: Draft, key: string): Tint {
  const text = app.store.block(draft.blockId)?.text ?? '';
  const cell = cellAtNow(draft);
  if (cell) return { thread: DRAFT, key, blockId: draft.blockId!, text, cell, active: true };
  const hit = draft.quote ? locate(text, draft.quote, draft.at) : null;
  return { thread: DRAFT, key, blockId: draft.blockId!, text, a: hit?.a, b: hit?.b, active: true };
}

/** where the cell a comment is on is now */
function cellAtNow(c: Pick<Comment, 'blockId' | 'cell'> | null | undefined): CellAt | null {
  const g = c?.cell ? gridOf(app.store.block(c.blockId)) : null;
  return g && findCell(g, c!.cell!);
}

/** owners' "look again next frame", for cards whose own height changed */
const schedulers = new Map<string, () => void>();

// ---------------- cards ----------------

const mine = (c: Comment) => c.createdBy === app.me.id;

function Who({ c }: { c: Comment }) {
  const a = author(c.createdBy);
  return (
    <div className="ccomment-head">
      <span className={cx('cavatar', a.agent && 'agent')} style={{ background: a.color }} aria-hidden="true">
        {a.agent ? '✦' : a.name.slice(0, 1).toUpperCase()}
      </span>
      <span className="cname">{a.name}</span>
      {a.agent && <span className="cagent">agent</span>}
      <span className="ctime" title={new Date(c.createdAt).toLocaleString()}>
        {timeAgo(c.createdAt)}
        {c.editedAt ? ' · edited' : ''}
      </span>
    </div>
  );
}

/** One comment. Its author can edit or delete it (`menu`: while its thread is in focus). */
function CommentBody({ c, owner, menu }: { c: Comment; owner: string; menu?: boolean }) {
  const [editing, setEditing] = useState(false);
  const readOnly = useObservable(app.readOnly);
  const items: MenuItem[] = [
    { id: 'edit', label: 'Edit', icon: 'ti-pencil', run: () => setEditing(true) },
    { id: 'del', label: c.threadId ? 'Delete reply' : 'Delete thread', icon: 'ti-trash', danger: true, run: () => removeComment(app.ws, c.id) },
  ];
  return (
    <div className="ccomment">
      <Who c={c} />
      {menu && !readOnly && mine(c) && !editing && (
        <button className="icon-btn ccomment-more" title="Edit or delete" aria-label="Edit or delete this comment" onClick={(e) => (e.stopPropagation(), openMenu(e.currentTarget.getBoundingClientRect(), items))}>
          <i aria-hidden="true" className="ti ti-pencil" />
        </button>
      )}
      {editing ? (
        <Composer
          initial={c.text}
          autoFocus
          placeholder="Edit comment"
          submitLabel="Save"
          onResize={() => schedulers.get(owner)?.()}
          onCancel={() => setEditing(false)}
          onSubmit={(text) => {
            editComment(app.ws, c.id, text);
            setEditing(false);
          }}
        />
      ) : (
        <div className="ccomment-text">
          <ModelText text={c.text} />
        </div>
      )}
    </div>
  );
}

function Assignment({ thread, editable }: { thread: Thread; editable: boolean }) {
  useObservable(app.sync, s => s.members);
  const id = thread.start.assignee;
  if (!editable && !id) return null;
  const who = id ? author(id) : null;
  const choices = assignmentChoices();
  const unavailable = id && !choices.some(m => m.id === id);
  const label = unavailable ? 'Assignee unavailable' : who ? `Assigned to ${who.me ? 'me' : who.name}` : 'Assign…';
  const icon = who?.agent ? 'ti-sparkles' : who ? 'ti-user-check' : 'ti-user-plus';
  if (!editable) return <div className="cthread-brief"><i aria-hidden="true" className={'ti ' + icon} /><span>{label}</span></div>;
  return (
    <div className="thread-assign">
      <label className={cx('assignment-picker', id && 'assigned')}>
        <i aria-hidden="true" className={'ti ' + icon} />
        <span>{label}</span>
        <i aria-hidden="true" className="ti ti-chevron-down" />
        <select aria-label="Assign thread" value={id ?? ''} onChange={e => assignThread(app.ws, thread.id, e.target.value || null)}>
          <option value="">Unassigned</option>
          {unavailable && <option value={id} disabled>{who?.name} (unavailable)</option>}
          {choices.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </label>
      {who?.agent && !unavailable && <div className="muted">The agent can check this thread. Assigning it won’t start a run.</div>}
    </div>
  );
}

export function ThreadCard({ thread: t, active, outlineKey, showLine }: { thread: Thread; active: boolean; outlineKey: string; showLine?: boolean }) {
  const readOnly = useObservable(app.readOnly);
  const takeKeyboard = useObservable(commentsUI, (u) => u.focus === t.id);
  const all = [t.start, ...t.replies];
  // Out of focus a thread is brief, so many fit beside a page and each stays near its line: how it began,
  // and one line saying what else is in it. In focus it opens in full.
  const shown = active ? all : [all[0]];
  const hidden = all.length - shown.length;
  const last = all[all.length - 1];
  const resizeSuggestion = useCallback(() => schedulers.get(outlineKey)?.(), [outlineKey]);
  const who = author(t.start.createdBy);
  const cell = threadCellName(t, displayText);
  const lost = t.anchor.state === 'detached';
  const jump = () => {
    if (!t.block) return;
    revealLine(outlineKey, t.block.id);
    const { cell: at } = t.anchor;
    // once the line it's in is unfolded
    if (at && !readOnly) setTimeout(() => tableControl(outlineKey, t.block!.id)?.show(at), 60);
  };
  const leave = () => {
    commentsUI.update({ active: null, focus: null });
    if (t.block && !readOnly && rowFor(outlineKey, t.block.id)) returnToCommentLine(outlineKey, t.block.id, t.start.cell);
  };
  const more = (e: React.MouseEvent) => {
    e.stopPropagation();
    openMenu(e.currentTarget.getBoundingClientRect(), [
      ...(t.block ? [{ id: 'go', label: t.anchor.cell ? 'Go to cell' : gridOf(t.block) ? 'Go to table' : 'Go to line', icon: 'ti-arrow-up-left', run: jump }] : []),
      { id: 'res', label: t.open ? 'Resolve' : 'Reopen', icon: t.open ? 'ti-check' : 'ti-rotate', run: () => setResolved(app.ws, t.id, t.open) },
    ]);
  };
  const about = cell ? ` on the cell ${cell}` : t.start.quote ? ` on “${t.start.quote}”` : t.block ? (gridOf(t.block) ? ' on a table' : ' on a line') : ' on this page';
  const replies = all.length > 1 ? `, ${all.length - 1} ${all.length === 2 ? 'reply' : 'replies'}` : '';
  return (
    <article
      className={cx('cthread', active && 'active', !t.open && 'resolved')}
      data-thread={t.id}
      aria-label={`${t.open ? 'Comment' : 'Resolved comment'} by ${who.name}${about}${replies}`}
      tabIndex={active ? undefined : 0}
      onMouseDown={(e) => {
        if (!(e.target as Element).closest('.cthread-actions')) setActive(t.id);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), commentsUI.update({ active: t.id, focus: t.id }));
      }}
    >
      {!readOnly && (
        <div className="cthread-actions">
          {t.open && (
            <button className="icon-btn" title="Resolve" aria-label="Resolve thread" onClick={() => setResolved(app.ws, t.id, true)}>
              <i aria-hidden="true" className="ti ti-check" />
            </button>
          )}
          <button className="icon-btn" title="More" aria-label="More" onClick={more}>
            <i aria-hidden="true" className="ti ti-dots" />
          </button>
        </div>
      )}
      {showLine && t.block && (
        <button className="cthread-line bare-btn" onClick={jump} title="Go to this line">
          {crumbLabel(t.block.text, 60) || 'Empty line'}
        </button>
      )}
      {cell && (
        <div className={cx('cthread-quote', !t.anchor.cell && 'detached')} title={t.anchor.cell ? undefined : 'This cell is no longer in the table'}>{cell}</div>
      )}
      {t.start.quote && (
        <div className={cx('cthread-quote', lost && 'detached')} title={lost ? `The ${cell ? 'cell' : 'line'} has been edited since: these words are no longer in it` : undefined}>
          <ModelText text={t.start.quote} />
        </div>
      )}
      <CommentBody c={shown[0]} owner={outlineKey} menu={active} />
      <Assignment thread={t} editable={active && t.open && !readOnly} />
      {t.start.suggest != null && !active && (
        <div className="cthread-brief" title="Suggested replacement">
          <i aria-hidden="true" className="ti ti-replace" /> <span>{t.start.suggest ? <ModelText text={t.start.suggest} /> : "Delete it"}</span>
        </div>
      )}
      {t.start.suggest != null && active && <Suggestion thread={t} readOnly={readOnly} onResize={resizeSuggestion} />}
      {hidden > 0 && (
        <div className="cthread-brief">
          <i aria-hidden="true" className="ti ti-corner-down-right" />{' '}
          <span>
            {hidden} {hidden === 1 ? 'reply' : 'replies'} · {author(last.createdBy).name} {timeAgo(last.createdAt)}
          </span>
        </div>
      )}
      {shown.slice(1).map((c) => (
        <CommentBody key={c.id} c={c} owner={outlineKey} menu />
      ))}
      {!t.open && t.start.resolvedAt && (
        <div className="cthread-resolved">
          <i aria-hidden="true" className="ti ti-check" /> Resolved by {author(t.start.resolvedBy ?? undefined).name} · {timeAgo(t.start.resolvedAt)}
        </div>
      )}
      {active && !readOnly && (
        <Composer key={t.id} autoFocus={takeKeyboard} placeholder={t.open ? 'Reply…' : 'Reply to reopen…'} submitLabel="Reply" onResize={() => schedulers.get(outlineKey)?.()} onLeave={leave} onSubmit={(text, assignee) => addReply(app.ws, t.id, text, assignee)} />
      )}
    </article>
  );
}

function DraftCard({ draft, onCancel = cancelDraft }: { draft: Draft; onCancel?: () => void }) {
  const me = author(app.me.id);
  const cancel = () => {
    onCancel();
    if (draft.blockId && rowFor(draft.key, draft.blockId)) returnToCommentLine(draft.key, draft.blockId, draft.cell);
  };
  const grid = gridOf(app.store.block(draft.blockId));
  const where = !draft.blockId ? 'page' : draft.cell ? 'cell' : grid ? 'table' : 'line';
  return (
    <article className="cthread active draft" aria-label="New comment">
      {draft.cell && <div className="cthread-quote">{cellName(draft.cell, grid, cellAtNow(draft), displayText)}</div>}
      {draft.quote && (
        <div className="cthread-quote">
          <ModelText text={draft.quote} />
        </div>
      )}
      <div className="ccomment-head">
        <span className="cavatar" style={{ background: me.color }} aria-hidden="true">
          {me.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="cname">{me.name}</span>
      </div>
      <Composer
        autoFocus
        placeholder={draft.quote ? 'Comment on these words…' : `Comment on this ${where}…`}
        submitLabel="Comment"
        onResize={() => schedulers.get(draft.key)?.()}
        onCancel={cancel}
        onSubmit={(text, assignee) => {
          const c = addThread(app.ws, { assignee, blockId: draft.blockId, pageId: draft.pageId, text, quote: draft.quote, at: draft.at, cell: cellAtNow(draft) });
          commentsUI.update({ draft: null, active: c.id, focus: null });
        }}
      />
    </article>
  );
}

// ---------------- without a margin: a popover (a sheet on a phone) ----------------

export function CommentsHost() {
  const ui = useObservable(commentsUI);
  useEffect(() => {
    // ⌘⌥M, as in Google Docs. Matched by the physical key: with ⌥ held, macOS types µ for M.
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'KeyM' || !e.altKey || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey)) return;
      if (commentOnSelection()) e.preventDefault();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  return (
    <>
      <SelectionButton />
      {ui.pop && <CommentsPop key={[ui.pop.key, ui.pop.blockId, ui.pop.cell?.at].join(':')} pop={ui.pop} />}
    </>
  );
}

function CommentsPop({ pop }: { pop: NonNullable<ReturnType<typeof commentsUI.get>['pop']> }) {
  const ui = useObservable(commentsUI);
  const readOnly = useObservable(app.readOnly);
  const [tab, setTab] = useState<'open' | 'resolved'>('open');
  const all = usePageThreads(pop.pageId, true);
  const at = pop.cell ? cellAtNow(pop) : null;
  const onLine = !pop.blockId ? all : all.filter((t) => t.block?.id === pop.blockId && (pop.cell === undefined || (at ? t.anchor.cell?.row === at.row && t.anchor.cell.col === at.col : !t.anchor.cell)));
  const what = !pop.blockId ? 'page' : pop.cell ? 'cell' : pop.cell === null ? 'table' : 'line';
  const threads = onLine.filter((t) => t.open === (tab === 'open'));
  const resolved = onLine.filter((t) => !t.open).length;
  const draft = ui.draft && ui.draft.key === pop.key ? ui.draft : null;
  const close = useCallback(() => commentsUI.update({ pop: null, draft: null }), []);
  const head = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.context-menu, .modal') || typeaheadVisible.get()) return;
      // Escape is for what opened last: a menu, a date picker or a sheet opened over this popover closes first
      // (Popover numbers each one as it opens, as its outside-press check does)
      const seq = Number(head.current?.closest<HTMLElement>('.popover')?.dataset.seq ?? 0);
      if ([...document.querySelectorAll<HTMLElement>('.popover[data-seq], .sheet-backdrop[data-seq]')].some((el) => Number(el.dataset.seq) > seq)) return;
      const t = e.target;
      if (t instanceof Element && t.closest('.ccomposer')) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  // tint what's being talked about while the popover is open
  useEffect(() => {
    const owner = 'pop:' + pop.key;
    const tints: Tint[] = threads.filter((t) => t.block).map((t) => ({ thread: t.id, key: pop.key, blockId: t.block!.id, text: t.subject, cell: t.anchor.cell, a: t.anchor.a, b: t.anchor.b, active: ui.active === t.id }));
    if (draft?.blockId) tints.push(draftTint(draft, pop.key));
    paint(owner, tints);
    return () => unpaint(owner);
  });
  return (
    <Popover x={pop.x} y={pop.y} anchorBottom={pop.top} width={340} onClose={close} className="cpop">
      <div className="cpop-head" ref={head}>
        <span className="cpop-title">Comments on this {what}</span>
        {resolved > 0 && (
          <button className="btn small ghost" aria-pressed={tab === 'resolved'} onClick={() => setTab(tab === 'open' ? 'resolved' : 'open')}>
            {tab === 'open' ? `${resolved} resolved` : 'Show open'}
          </button>
        )}
        <button className="icon-btn" title="Close (Esc)" aria-label="Close comments" onClick={close}>
          <i aria-hidden="true" className="ti ti-x" />
        </button>
      </div>
      <div className="cpop-list">
        {threads.map((t) => (
          <ThreadCard key={t.id} thread={t} active={ui.active === t.id} outlineKey={pop.key} showLine={!pop.blockId} />
        ))}
        {!threads.length && !draft && <div className="cpop-empty">{tab === 'open' ? `No open comments on this ${what}` : 'Nothing resolved'}</div>}
        {draft ? (
          <DraftCard draft={draft} onCancel={onLine.length ? cancelDraft : close} />
        ) : (
          !readOnly &&
          tab === 'open' && (
            <button className="cpop-add bare-btn" onClick={() => commentsUI.update({ draft: { key: pop.key, pageId: pop.pageId, blockId: pop.blockId, quote: null, at: null, cell: pop.cell }, active: null })}>
              <i aria-hidden="true" className="ti ti-message-plus" /> {pop.blockId ? `Add a comment on this ${what}` : 'Comment on this page'}
            </button>
          )
        )}
      </div>
    </Popover>
  );
}
