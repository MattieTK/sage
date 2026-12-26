// A preview of what a link points to, shown when the pointer rests on it: a page's title, collection, key
// properties and first lines; a block reference's line, page and path; a journal day's first lines.
//
// One card for the whole app, mounted once (LinkPreviewHost). Anything that links somewhere says what in a
// `data-preview` attribute (shared/preview.ts), and the host finds it by listening on the document, so a call
// site adds one attribute and nothing re-renders when a card opens: the card reads the store itself.
//
// It behaves like a tooltip: it opens only once the pointer has rested on a link, never during a press, a drag
// or a selection, nor over a menu, picker or dialog, nor for touch; it closes when the pointer has left both
// the link and the card, on Escape, on any key (typing), on a press elsewhere and on scrolling. It never takes
// focus, so the caret in the line being edited stays where it is.
import { useEffect, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { Debouncer } from '@tanstack/react-pacer';
import type { Block, Field, Page } from '../../shared/types';
import { TASK_FLAGS } from '../../shared/types';
import { journalTitle } from '../../shared/dates';
import { parsePreviewKey, previewFields, previewLines, type PreviewLine, type PreviewTarget } from '../../shared/preview';
import { app } from '../client/app';
import { Observable, useData, useObservable } from '../client/observable';
import { Popover } from './Menu';
import { PropValue } from './Properties';
import { pageTitle, pageIcon, aside, openJournal, openPageByTitle } from './actions';
import { cx, timeAgo } from './util';
import { trashedByOf, trashedTime, trasherName } from './trash';
import { displayText, crumbLabel, widgetMacro } from './outliner/tokens';

/** how long the pointer rests on a link before its card opens */
const REST = 350;
/** how long a card stays after the pointer leaves the link and the card, so the pointer can cross the gap */
const GRACE = 250;
/** the space between the link's line and the card */
const GAP = 4;
const WIDTH = 320;
const LINES = 4;
const FIELDS = 5;

interface Shown {
  key: string;
  target: PreviewTarget;
  anchor: HTMLElement;
  /** where the card goes (Popover's x and y), and where its bottom goes instead when there's no room below */
  x: number;
  y: number;
  flip: number;
}

const shown = new Observable<Shown | null>(null);

// ---------- what a target shows ----------

const me = () => app.sync.get().you?.id ?? app.me.id;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** a line as it reads in a preview, or null for one that isn't text (a query, an embed) */
const lineText = (b: Block) => (widgetMacro(b.text) ? null : b.type === 'code' ? (b.text ?? '').split('\n')[0] : displayText(b.text ?? ''));

const pageLines = (p: Page) => previewLines(app.store, p.id, null, LINES, lineText);

type Card =
  | { t: 'page'; page: Page; lines: PreviewLine[] }
  | { t: 'missing'; title: string }
  | { t: 'trashed'; page: Page }
  | { t: 'day'; date: string; lines: PreviewLine[] }
  | { t: 'ref'; block: Block; page: Page | undefined; path: string[]; lines: PreviewLine[] };

/** what a target's card shows as the store has it now, or null when there's nothing to preview */
function describe(target: PreviewTarget): Card | null {
  const s = app.store;
  const day = (date: string): Card | null => {
    const p = s.journalPage(date, me());
    const lines = p ? pageLines(p) : [];
    return lines.length ? { t: 'day', date, lines } : null;
  };
  const page = (p: Page | undefined): Card | null => {
    if (p && s.trashOf(p)) return { t: 'trashed', page: p };
    if (!p || p.deleted) return null;
    if (p.journalDate) return day(p.journalDate);
    return { t: 'page', page: p, lines: pageLines(p) };
  };
  switch (target.kind) {
    case 'page': {
      // a property can still hold a page that's since gone to the trash: its card says so
      const p = s.pages.get(target.v);
      return page(p?.collectionId ? p : undefined);
    }
    case 'tag':
      return page(s.pageByTitle(target.v));
    case 'title': {
      const p = s.pageByTitle(target.v) ?? s.trashedByTitle(target.v);
      if (p) return page(p);
      return isDay(target.v) ? day(target.v) : { t: 'missing', title: target.v };
    }
    case 'date':
      return day(target.v);
    case 'ref': {
      const b = s.block(target.v);
      if (!b || b.deleted) return null;
      const rawPage = s.pages.get(b.pageId);
      if (rawPage && s.trashOf(rawPage)) return { t: 'trashed', page: rawPage };
      const page = s.page(b.pageId);
      if (!page) return null;
      return {
        t: 'ref',
        block: b,
        page,
        path: s.ancestors(b.id).map((a) => crumbLabel(a.text, 24)),
        lines: b.collapsed ? [] : previewLines(s, b.pageId, b.id, LINES - 1, lineText),
      };
    }
  }
}

// ---------- opening and closing ----------

/** the pointer's last position, to tell a pointer that moved from one that only had the page move under it */
let px = -1;
let py = -1;
/** After a key, a press or a scroll, nothing opens until the pointer moves away from where it was: the page
    moving under a still pointer (typing reflows a line, a scroll) isn't a pointer coming to rest on a link. */
let quiet: { x: number; y: number } | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
/** the `title` taken off the element whose native tooltip would show next to the card */
let held: { el: Element; title: string } | null = null;

/** another floating thing is open (a menu, a picker, autocomplete, a dialog, the palette): no card over it */
const busy = () => !!document.querySelector('.popover:not(.link-preview), .modal, .palette');

const rest = new Debouncer((el: HTMLElement) => open(el), { wait: REST });

function open(el: HTMLElement) {
  const key = el.dataset.preview;
  const target = parsePreviewKey(key);
  if (!key || !target || !el.isConnected || busy()) return;
  if (!describe(target)) return;
  const at = place(el);
  if (!at) return;
  cancelHide();
  release();
  // the card says what the link is; a native tooltip on top of it would be a second one
  const titled = el.closest('[title]');
  if (titled) {
    held = { el: titled, title: titled.getAttribute('title') ?? '' };
    titled.removeAttribute('title');
  }
  el.setAttribute('aria-describedby', 'link-preview');
  shown.set({ key, target, anchor: el, ...at });
}

/**
 * Where a link's card goes. A link in a line of text gets it under the line (over it when there's no room
 * below), so the line stays readable. A link in a list (a property chip, a table cell, a relation row, a
 * backlink's page) gets it beside, so the pointer can go on down the list to the next one without the card
 * in its way; under it only when there's room on neither side.
 */
function place(el: HTMLElement): { x: number; y: number; flip: number } | null {
  const rects = [...el.getClientRects()];
  // a link that wraps: the card starts where the part under the pointer starts and clears all its lines
  const r = rects.find((x) => py >= x.top && py <= x.bottom) ?? rects[0];
  if (!r) return null;
  const all = el.getBoundingClientRect();
  const width = Math.min(WIDTH, window.innerWidth - 16);
  if (!el.closest('.content')) {
    const box = extent(el);
    const right = box.right + GAP * 2;
    const left = box.left - GAP * 2 - width;
    // Popover puts the card's top at y, or its bottom 4px above `flip`: either way level with the link
    if (right + width <= window.innerWidth - 8) return { x: right, y: box.top, flip: box.bottom + 4 };
    if (left >= 8) return { x: left, y: box.top, flip: box.bottom + 4 };
  }
  // the link's own box, widened to its line box
  const lh = parseFloat(getComputedStyle(el).lineHeight);
  const pad = Number.isFinite(lh) ? Math.max(0, (lh - r.height) / 2) : 0;
  return { x: r.left, y: all.bottom + pad + GAP, flip: all.top - pad - GAP + 4 };
}

/** the part of a link that shows: a block (a row's title) is as wide as its text, not as its column */
function extent(el: HTMLElement): DOMRect {
  const b = el.getBoundingClientRect();
  if (getComputedStyle(el).display.startsWith('inline')) return b;
  const range = document.createRange();
  range.selectNodeContents(el);
  const t = range.getBoundingClientRect();
  return new DOMRect(b.left, b.top, Math.max(0, Math.min(b.right, t.right) - b.left), b.height);
}

/** give back the tooltip and description taken while a card was open */
function release() {
  const cur = shown.get();
  cur?.anchor.removeAttribute('aria-describedby');
  if (held && !held.el.hasAttribute('title')) held.el.setAttribute('title', held.title);
  held = null;
}

/** close the card, and forget a link the pointer is resting on */
export function closePreview() {
  rest.cancel();
  hide();
}

/** close the card; a link the pointer has moved on to still opens its own */
function hide() {
  cancelHide();
  if (!shown.get()) return;
  release();
  shown.set(null);
}

function cancelHide() {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
}

/** close after the grace period, unless the pointer comes back first; started once, not restarted by moving */
function leave() {
  if (shown.get() && !hideTimer) hideTimer = setTimeout(hide, GRACE);
}

const hush = () => {
  closePreview();
  quiet = { x: px, y: py };
};

function onMove(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return;
  px = e.clientX;
  py = e.clientY;
  if (quiet) {
    if (Math.hypot(px - quiet.x, py - quiet.y) < 4) return;
    quiet = null;
  }
  // a press in progress is a click, a drag or a selection: nothing opens until it's over
  if (e.buttons) return void rest.cancel();
  const t = e.target as Element | null;
  const cur = shown.get();
  // inside the card: it stays, and the links in it don't open cards of their own
  if (cur && t?.closest?.('.link-preview')) return void (cancelHide(), rest.cancel());
  const el = t?.closest?.('[data-preview]') as HTMLElement | null;
  if (cur && el && (el === cur.anchor || (el.dataset.preview === cur.key && !cur.anchor.isConnected))) {
    if (el !== cur.anchor) {
      // the same link, drawn again (the line was re-rendered under the pointer)
      el.setAttribute('aria-describedby', 'link-preview');
      shown.set({ ...cur, anchor: el });
    }
    cancelHide();
    rest.cancel();
    return;
  }
  if (el) rest.maybeExecute(el);
  else rest.cancel();
  if (cur) leave();
}

function onOut(e: PointerEvent) {
  if (e.pointerType !== 'mouse' || e.relatedTarget) return;
  // left the window
  rest.cancel();
  leave();
}

function onDown(e: PointerEvent) {
  // a press in the card is a click on it (its title, a chip); anywhere else the card is in the way
  if ((e.target as Element | null)?.closest?.('.link-preview')) return;
  px = e.clientX;
  py = e.clientY;
  hush();
}

function onKey(e: KeyboardEvent) {
  // holding ⌘ or Ctrl to open the page aside, or ⇧, isn't typing
  if (e.key === 'Meta' || e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt') return;
  if (e.key === 'Escape' && shown.get()) {
    e.preventDefault();
    e.stopPropagation();
  }
  hush();
}

function onScroll(e: Event) {
  if ((e.target as Element | null)?.closest?.('.link-preview')) return;
  hush();
}

// ---------- the card ----------

/** Mounted once (Shell): listens for links to rest on and shows the one card. */
export function LinkPreviewHost() {
  useEffect(() => {
    const opts = { capture: true } as const;
    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerout', onOut, { passive: true });
    document.addEventListener('pointerdown', onDown, opts);
    document.addEventListener('keydown', onKey, opts);
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('dragstart', closePreview, opts);
    window.addEventListener('blur', closePreview);
    return () => {
      closePreview();
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointerdown', onDown, opts);
      document.removeEventListener('keydown', onKey, opts);
      document.removeEventListener('scroll', onScroll, opts);
      document.removeEventListener('dragstart', closePreview, opts);
      window.removeEventListener('blur', closePreview);
    };
  }, []);
  const s = useObservable(shown);
  if (!s) return null;
  return <PreviewCard key={s.key} shown={s} />;
}

function PreviewCard({ shown: s }: { shown: Shown }) {
  // read when it opens and kept fresh while it's open: a task ticked elsewhere, a status changed
  const card = useData(app.store, () => describe(s.target), [s.key]);
  useEffect(() => {
    if (!card) closePreview(); // what it showed is gone
  }, [card]);
  if (!card) return null;
  return (
    <Popover x={s.x} y={s.y} anchorBottom={s.flip} width={WIDTH} className="link-preview">
      <div
        id="link-preview"
        role="tooltip"
        className="lp"
        // never takes focus: the line being edited keeps its caret
        onMouseDown={(e) => e.preventDefault()}
        // what a click opens replaces what the card was about
        onClickCapture={(e) => (e.target as Element).closest('.lp-title, .chip.link') && setTimeout(closePreview)}
      >
        <CardBody card={card} />
      </div>
    </Popover>
  );
}

function CardBody({ card }: { card: Card }) {
  switch (card.t) {
    case 'missing': {
      // a reader can't make the page, so there's nothing to click
      const ro = app.readOnly.get();
      return (
        <>
          <Head icon="ti-file-plus" title={card.title} missing open={ro ? undefined : (e) => openPageByTitle(card.title, e)} />
          <div className="lp-empty">{ro ? 'No page yet' : 'No page yet · click to create'}</div>
        </>
      );
    }
    case 'trashed': {
      const p = card.page;
      const where = app.store.trashOf(p);
      const by = where?.by === 'page' ? trashedByOf(p) : undefined;
      return (
        <>
          <Head icon={pageIcon(p)} title={pageTitle(p)} sub="In the trash" open={(e) => app.openPage(p.id, { aside: aside(e) })} />
          <div className="lp-empty lp-trashed">
            <i aria-hidden="true" className="ti ti-trash" />
            {where?.by === 'collection'
              ? `Its collection “${where.collection.name}” is in the trash. Open it to restore it.`
              : `Moved to the trash ${timeAgo(trashedTime(app.store, p))}${by && by !== app.me.id ? ` by ${trasherName(by)}` : ''}. Open it to restore it.`}
          </div>
        </>
      );
    }
    case 'day':
      return (
        <>
          <Head icon="ti-calendar-event" title={journalTitle(card.date)} sub="Journal" open={(e) => openJournal(card.date, e)} />
          <Lines lines={card.lines} />
        </>
      );
    case 'ref': {
      const { block: b, page: p } = card;
      return (
        <>
          <Head icon={pageIcon(p)} title={pageTitle(p)} open={(e) => app.openPage(b.pageId, { focus: b.id, aside: aside(e) })} />
          {card.path.length > 0 && <div className="lp-path">{card.path.join(' › ')}</div>}
          <Lines lines={[{ block: b, text: lineText(b)?.trim() || 'Empty line', depth: 0 }, ...card.lines.map((l) => ({ ...l, depth: Math.min(2, l.depth + 1) }))]} />
        </>
      );
    }
    case 'page': {
      const p = card.page;
      const c = app.store.collection(p.collectionId);
      const fields = previewFields(p, c, FIELDS);
      return (
        <>
          <Head icon={pageIcon(p)} title={pageTitle(p)} sub={c?.name} open={(e) => app.openPage(p.id, { aside: aside(e) })} />
          {fields.length > 0 && (
            <div className="lp-props">
              {fields.map((f) => (
                <span key={f.id} className="lp-prop" title={labelled(f) ? undefined : f.label}>
                  {labelled(f) && <span className="k">{f.label}</span>}
                  <PropValue field={f} page={p} compact />
                </span>
              ))}
            </div>
          )}
          {card.lines.length ? <Lines lines={card.lines} /> : !fields.length && <div className="lp-empty">Nothing written yet</div>}
        </>
      );
    }
  }
}

/** A chip says what it is (a status, a person, a page), but a date doesn't say which date it is, nor a number
    what it counts, and two texts side by side ("Engineering Manager", "Larkspur") run together. */
const labelled = (f: Field) => f.type === 'datetime' || f.type === 'number' || f.type === 'formula' || f.type === 'text';

function Head({ icon, title, sub, missing, open }: { icon: string; title: string; sub?: string; missing?: boolean; open?: (e: ReactMouseEvent) => void }) {
  return (
    <div className="lp-head">
      <i aria-hidden="true" className={'ti ' + icon} />
      <span className={cx('lp-title', missing && 'missing', !open && 'inert')} onClick={open}>
        {title}
      </span>
      {sub && <span className="lp-sub">{sub}</span>}
    </div>
  );
}

function Lines({ lines }: { lines: PreviewLine[] }) {
  return (
    <div className="lp-lines">
      {lines.map(({ block: b, text, depth }) => (
        <div key={b.id} className={cx('lp-line', b.type === 'heading' && 'heading')} style={{ ['--d' as string]: depth } as CSSProperties}>
          {b.type === 'task' ? <TaskBox b={b} /> : <span className="lp-dot" />}
          <span className={cx('lp-text', b.type === 'task' && (b.status === 'done' || b.status === 'canceled') && 'closed')}>{text}</span>
        </div>
      ))}
    </div>
  );
}

/** a task's checkbox as the outline draws it (Outliner.tsx), smaller */
function TaskBox({ b }: { b: Block }) {
  const done = b.status === 'done';
  const canceled = b.status === 'canceled';
  const flag = TASK_FLAGS.find((f) => f.status === b.status);
  const flagged = flag && !done && !canceled && flag.status !== 'todo';
  return (
    <span className={cx('checkbox', done && 'done', canceled && 'canceled', flagged && 'flag')} style={{ ['--flag' as string]: flag?.color } as CSSProperties}>
      {done ? <i aria-hidden="true" className="ti ti-check" /> : canceled ? <i aria-hidden="true" className="ti ti-x" /> : flagged && flag.icon ? <i aria-hidden="true" className={'ti ' + flag.icon} /> : null}
    </span>
  );
}
