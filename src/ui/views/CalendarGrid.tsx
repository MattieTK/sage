// The month of a calendar view. Weeks share the height left in the panel, and a day lists the pages that fit
// in its share, then says how many more there are. On a phone, seven columns can't hold titles: days show a
// dot per page (or a count), and the tapped day's pages are listed under the month.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Collection, Field, Page } from '../../../shared/types';
import { dayOverflow, linesThatFit, monthWeeks, moveToDay, pagesByDay } from '../../../shared/calendar';
import { fromIso, iso, todayIso } from '../../../shared/dates';
import { app } from '../../client/app';
import { useObservable } from '../../client/observable';
import { NARROW, useMedia } from '../../client/media';
import { Popover } from '../Menu';
import { pageIsDone } from '../Properties';
import { cx, keyboardOverlayOpen } from '../util';
import { aside, newPage, pageIcon, pageTitle } from '../actions';
import { useSearchNote } from './CollectionSearch';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** a phone's day shows a dot per page up to this many, then the number */
const MAX_DOTS = 3;

const firstOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const dayTitle = (day: string) => fromIso(day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

/** A page's state, for its colour: its value for the first choice property of its collection (usually Status). */
function pageState(p: Page): { label: string; color?: string } | null {
  const f = app.store.collection(p.collectionId)?.fields.find((x) => x.type === 'choice');
  const v = f && p.props?.[f.id];
  const id = Array.isArray(v) ? v[0] : v;
  return f?.choices?.find((ch) => ch.id === id) ?? null;
}

const stateStyle = (st: { color?: string } | null) => (st?.color ? ({ ['--c' as string]: st.color } as React.CSSProperties) : undefined);

interface DragHandlers {
  onDragStart: (e: React.DragEvent, p: Page) => void;
  onDragEnd: () => void;
}

export function CalendarGrid({ c, field: f, pages }: { c: Collection; field: Field; pages: Page[] }) {
  const readOnly = useObservable(app.readOnly);
  const compact = useMedia(NARROW);
  const canAdd = c.kind !== 'dynamic' && !readOnly;
  const [month, setMonth] = useState(() => firstOfMonth(new Date()));
  const [over, setOver] = useState<string | null>(null);
  const dragging = useRef<string | null>(null);
  /** a search's match that an event's title doesn't show, for its tooltip */
  const searchNote = useSearchNote();
  /** how many lines fit in a day, measured from the grid as it is laid out */
  const [slots, setSlots] = useState(0);
  /** The day whose full list is open, and where its cell was. The list is `lifted` out of the way while one of
      its pages is dragged to another day; that ends with the list, since a drop closes it and a row that's
      gone gets no dragend. */
  const [more, setMore] = useState<{ day: string; rect: DOMRect; lifted?: boolean } | null>(null);
  /** the day a phone lists under the month */
  const [picked, setPicked] = useState(todayIso);
  const grid = useRef<HTMLDivElement>(null);

  const weeks = useMemo(() => monthWeeks(month.getFullYear(), month.getMonth()), [month]);
  const byDay = useMemo(() => pagesByDay(pages, f.id), [pages, f.id]);
  const t = todayIso();
  const closeMore = useCallback(() => setMore(null), []);

  // Every week has the same height, so one day's box says how many lines fit in any of them. It changes with
  // the panel's size and with the number of weeks in the month, both of which resize that box.
  useLayoutEffect(() => {
    const box = grid.current?.querySelector<HTMLElement>('.cal-events');
    if (!box) return;
    const measure = () => {
      const cs = getComputedStyle(box);
      setSlots(linesThatFit(box.getBoundingClientRect().height, parseFloat(cs.gridAutoRows), parseFloat(cs.rowGap)));
    };
    measure();
    let first = true;
    const ro = new ResizeObserver(() => {
      measure();
      // an open list is anchored to where its day was
      if (!first) setMore(null);
      first = false;
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [compact]);

  const go = (d: Date) => {
    setMonth(firstOfMonth(d));
    setMore(null);
  };
  const add = (day: string) => {
    if (!canAdd) return;
    setMore(null);
    newPage(c.id, '', { aside: true, props: { [f.id]: day } });
  };
  const open = (p: Page, e: { metaKey?: boolean; ctrlKey?: boolean; button?: number }) => app.openPage(p.id, { aside: aside(e) || true });
  const drag: DragHandlers = {
    onDragStart: (e, p) => {
      dragging.current = p.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', pageTitle(p));
    },
    onDragEnd: () => {
      dragging.current = null;
      setOver(null);
      setMore((m) => (m?.lifted ? { ...m, lifted: false } : m));
    },
  };
  const drop = (day: string) => {
    const p = dragging.current ? app.store.page(dragging.current) : null;
    dragging.current = null;
    setOver(null);
    setMore(null);
    if (!p || readOnly) return;
    const next = moveToDay(p.props?.[f.id], day);
    if (JSON.stringify(next) !== JSON.stringify(p.props?.[f.id])) app.ws.setProp(p.id, f.id, next);
  };

  // the day a phone lists: the tapped one while its month is shown, otherwise today or the month's first day
  const inMonth = (day: string) => fromIso(day).getMonth() === month.getMonth() && fromIso(day).getFullYear() === month.getFullYear();
  const listed = inMonth(picked) ? picked : inMonth(t) ? t : iso(month);
  const morePages = more ? (byDay.get(more.day) ?? []) : [];

  return (
    <div className={cx('calendar', compact && 'compact')}>
      <div className="cal-head">
        {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        <span className="spacer" />
        <button className="icon-btn" title="Previous month" aria-label="Previous month" onClick={() => go(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><i aria-hidden="true" className="ti ti-chevron-left" /></button>
        <button className="btn small ghost" onClick={() => (go(new Date()), setPicked(todayIso()))}>Today</button>
        <button className="icon-btn" title="Next month" aria-label="Next month" onClick={() => go(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><i aria-hidden="true" className="ti ti-chevron-right" /></button>
      </div>
      <div className="cal-grid" ref={grid} style={{ ['--cal-weeks' as string]: weeks.length } as React.CSSProperties}>
        {WEEKDAYS.map((d) => (
          <div key={d} className="cal-dow">{d}</div>
        ))}
        {/* days are keyed by their place in the grid, so another month reuses the cells */}
        {weeks.flat().map((d, i) => {
          const k = iso(d);
          const all = byDay.get(k) ?? [];
          const { shown, more: rest } = dayOverflow(all.length, slots);
          return (
            <div
              key={i}
              className={cx('cal-day', d.getMonth() !== month.getMonth() && 'other', k === t && 'today', over === k && 'over', compact && k === listed && 'picked')}
              onDragOver={readOnly ? undefined : (e) => (e.preventDefault(), setOver(k))}
              // moving onto something inside the day isn't leaving it
              onDragLeave={readOnly ? undefined : (e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
              onDrop={readOnly ? undefined : (e) => (e.preventDefault(), drop(k))}
              // a phone: tapping a day lists it, and one from the month before or after turns to that month
              onClick={compact ? () => (setPicked(k), d.getMonth() !== month.getMonth() && go(d)) : undefined}
              onDoubleClick={compact ? undefined : (e) => !(e.target as HTMLElement).closest('.cal-event, button') && add(k)}
            >
              <div className="cal-day-head">
                <span className="d">{d.getDate()}</span>
                {canAdd && !compact && (
                  <button className="icon-btn cal-add" title={`New ${c.itemName ?? 'page'} on ${dayTitle(k)}`} aria-label={`New ${c.itemName ?? 'page'} on ${dayTitle(k)}`} onClick={() => add(k)}>
                    <i aria-hidden="true" className="ti ti-plus" />
                  </button>
                )}
              </div>
              {compact ? (
                <div className="cal-dots" aria-label={all.length ? `${all.length} on ${dayTitle(k)}` : undefined}>
                  {all.length > MAX_DOTS
                    ? <span className="cal-count">{all.length}</span>
                    : all.map((p) => {
                        const st = pageState(p);
                        return <span key={p.id} className={cx('cal-dot', st?.color && 'colored', pageIsDone(p) && 'done')} style={stateStyle(st)} />;
                      })}
                </div>
              ) : (
                <div className="cal-events">
                  {all.slice(0, shown).map((p) => {
                    const st = pageState(p);
                    const why = searchNote(p, []);
                    return (
                      <div
                        key={p.id}
                        className={cx('cal-event', st?.color && 'colored', pageIsDone(p) && 'done')}
                        style={stateStyle(st)}
                        title={pageTitle(p) + (st ? ` · ${st.label}` : '') + (why ? '\n' + why.text : '')}
                        draggable={!readOnly}
                        onDragStart={(e) => drag.onDragStart(e, p)}
                        onDragEnd={drag.onDragEnd}
                        onClick={(e) => open(p, e)}
                      >
                        {pageTitle(p)}
                      </div>
                    );
                  })}
                  {rest > 0 && (
                    <button className="cal-more" title={`All ${all.length} on ${dayTitle(k)}`} onClick={(e) => setMore({ day: k, rect: e.currentTarget.closest('.cal-day')!.getBoundingClientRect() })}>
                      +{rest}<span className="w"> more</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {compact && (
        <div className="cal-agenda">
          <DayPages day={listed} pages={byDay.get(listed) ?? []} itemName={c.itemName} onAdd={canAdd ? add : undefined} onOpen={open} drag={readOnly ? undefined : drag} />
        </div>
      )}
      {more && !compact && morePages.length > 0 && (
        // over its day, top edges together; when that runs off the window, bottom edges together instead
        <Popover x={more.rect.left} y={more.rect.top} anchorBottom={more.rect.bottom + 4} onClose={closeMore} width={Math.max(360, more.rect.width)} className={cx('cal-day-pop', more.lifted && 'lifted')}>
          <DayPages
            day={more.day}
            pages={morePages}
            itemName={c.itemName}
            onAdd={canAdd ? add : undefined}
            onOpen={(p, e) => (setMore(null), open(p, e))}
            // once the drag is under way the list gets out of the way of the days beneath it; hiding it any
            // sooner would take the dragged row's picture with it
            drag={readOnly ? undefined : { onDragStart: (e, p) => (drag.onDragStart(e, p), void setTimeout(() => setMore((m) => m && { ...m, lifted: true }), 0)), onDragEnd: drag.onDragEnd }}
            keys
            onClose={closeMore}
          />
        </Popover>
      )}
    </div>
  );
}

/** One day's pages in full: the date as a heading, then each page with its icon and state. A row opens its
    page and can be dragged to another day. With `keys`, the arrow keys and Enter work the list and Escape closes it. */
function DayPages({ day, pages, itemName, onAdd, onOpen, drag, keys, onClose }: { day: string; pages: Page[]; itemName?: string | null; onAdd?: (day: string) => void; onOpen: (p: Page, e: { metaKey?: boolean; ctrlKey?: boolean; button?: number }) => void; drag?: DragHandlers; keys?: boolean; onClose?: () => void }) {
  const [active, setActive] = useState(keys ? 0 : -1);
  const cur = keys && pages.length ? Math.max(0, Math.min(active, pages.length - 1)) : -1;
  const list = useRef<HTMLDivElement>(null);
  // the handler reads these as they are now: the list stays open while its pages change
  const now = useRef({ pages, active: cur, onOpen, onClose });
  now.current = { pages, active: cur, onOpen, onClose };
  useEffect(() => {
    if (!keys) return;
    const key = (e: KeyboardEvent) => {
      if (keyboardOverlayOpen()) return;
      const { pages, active, onOpen, onClose } = now.current;
      if (e.key === 'Escape') onClose?.();
      else if (e.key === 'ArrowDown') setActive(Math.max(0, Math.min(pages.length - 1, active + 1)));
      else if (e.key === 'ArrowUp') setActive(Math.max(0, active - 1));
      else if (e.key === 'Enter' && pages[active] && !(e.target as HTMLElement).closest?.('.cal-day-title')) onOpen(pages[active], e);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const mo = new MutationObserver(() => {
      if (document.querySelector('.palette, .modal, dialog[open]')) now.current.onClose?.();
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      mo.disconnect();
    };
  }, [keys]);
  useEffect(() => {
    list.current?.querySelector('.menu-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [cur]);
  return (
    <>
      <div className="cal-day-title">
        {dayTitle(day)}
        <span className="n">{pages.length || ''}</span>
        <span className="spacer" />
        {onAdd && (
          <button className="icon-btn" title={`New ${itemName ?? 'page'} on ${dayTitle(day)}`} aria-label={`New ${itemName ?? 'page'} on ${dayTitle(day)}`} onClick={() => onAdd(day)}>
            <i aria-hidden="true" className="ti ti-plus" />
          </button>
        )}
      </div>
      <div className="cal-day-list" ref={list}>
        {pages.map((p, i) => {
          const st = pageState(p);
          return (
            <div
              key={p.id}
              className={cx('menu-item', i === cur && 'active', pageIsDone(p) && 'done')}
              draggable={!!drag}
              onDragStart={drag && ((e) => drag.onDragStart(e, p))}
              onDragEnd={drag?.onDragEnd}
              onMouseEnter={keys ? () => setActive(i) : undefined}
              onClick={(e) => onOpen(p, e)}
            >
              <i aria-hidden="true" className={'ti ' + pageIcon(p)} />
              <span className="t">{pageTitle(p)}</span>
              {st && <span className="chip colored" style={{ ['--c' as string]: st.color ?? 'var(--bg-3)' } as React.CSSProperties}>{st.label}</span>}
            </div>
          );
        })}
        {!pages.length && <div className="cal-day-empty">Nothing on this day.</div>}
      </div>
    </>
  );
}
