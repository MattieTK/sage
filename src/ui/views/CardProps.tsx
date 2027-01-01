// Properties on a board card, a gallery card and a list row, edited where they're shown.
// A click on a value opens the same editor the page and the table use, anchored to it; the card's "…" sets the
// properties that have no value to click (empty ones) or whose value is a link. What each does is decided in
// cardPropRules.ts.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Field, Page } from '../../../shared/types';
import { app } from '../../client/app';
import { Observable, useData, useObservable } from '../../client/observable';
import { openMenu, type MenuItem } from '../Menu';
import { displayValues } from '../../../shared/pagesearch';
import { PropValue, PropEditor, FIELD_ICONS, toggleCheckbox } from '../Properties';
import { cardMenuFields, cardPropClick, isEmpty, menuValue } from './cardPropRules';

// ---------- the one open editor ----------

interface OpenProp {
  seq: number;
  pageId: string;
  fieldId: string;
  /** where the editor hangs: the value that was clicked, or the card's "…" */
  rect: DOMRect;
  /** marked (`data-prop-open`) while the editor is open: a value stays highlighted, the "…" stays shown */
  anchor: HTMLElement;
  /** the card the value is on */
  card: HTMLElement | null;
  /** opened with the keyboard: where focus returns when the editor closes */
  focus?: HTMLElement;
}

// One editor for the whole app, outside the views: opening it re-renders nothing but itself, however many
// cards the view holds, and its state survives the view re-rendering under it.
const open = new Observable<OpenProp | null>(null);
let seq = 0;

function openProp(pageId: string, fieldId: string, anchor: HTMLElement, at: Element, focus?: HTMLElement) {
  const card = anchor.closest<HTMLElement>('.card, .list-item');
  open.set({ seq: ++seq, pageId, fieldId, anchor, rect: at.getBoundingClientRect(), card, focus });
}

/** whether any of `r`, a place on `card`, can be seen: inside the window and everything that scrolls or clips the card */
function inView(r: DOMRect, card: Element): boolean {
  let top = Math.max(r.top, 0);
  let bottom = Math.min(r.bottom, window.innerHeight);
  let left = Math.max(r.left, 0);
  let right = Math.min(r.right, window.innerWidth);
  for (let a: Element | null = card; a; a = a.parentElement) {
    const o = getComputedStyle(a);
    if (o.overflowX === 'visible' && o.overflowY === 'visible') continue;
    const c = a.getBoundingClientRect();
    if (o.overflowY !== 'visible') (top = Math.max(top, c.top)), (bottom = Math.min(bottom, c.bottom));
    if (o.overflowX !== 'visible') (left = Math.max(left, c.left)), (right = Math.min(right, c.right));
  }
  return bottom > top && right > left;
}

export function CardPropEditorHost() {
  const o = useObservable(open);
  return o ? <CardPropEditor key={o.seq} o={o} /> : null;
}

function CardPropEditor({ o }: { o: OpenProp }) {
  const readOnly = useObservable(app.readOnly);
  // ids are kept, and the page and the property are looked up as they are now (see "stays open while it writes")
  const page = useData(app.store, () => app.store.page(o.pageId) ?? null, [o.pageId]);
  const field = useData(app.store, () => app.store.collection(page?.collectionId)?.fields.find((x) => x.id === o.fieldId) ?? null, [page?.collectionId, o.fieldId]);
  const version = useData(app.store, () => app.store.version, []);
  const close = useCallback(() => open.set((cur) => (cur === o ? null : cur)), [o]);
  useEffect(() => {
    o.anchor.setAttribute('data-prop-open', '');
    return () => {
      o.anchor.removeAttribute('data-prop-open');
      if (o.focus?.isConnected && document.activeElement === document.body) o.focus.focus();
    };
  }, [o]);
  const gone = !page || !field || readOnly;
  // The editor belongs to its card, and a change can move the card. Within its column or group (the view is
  // sorted by what was just changed, or by "modified") the editor goes with it, so several values can be
  // picked in a row. When the card leaves (another column, for the property a board is grouped by; trashed;
  // filtered out) or lands out of sight, the editor closes rather than float where the card was. This runs in
  // the commit that moved the card, before anything is painted.
  const [rect, setRect] = useState(o.rect);
  const at = useRef(o.rect);
  const cardAt = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (gone) return close();
    const c = o.card;
    if (!c) return;
    if (!c.isConnected) return close();
    const now = c.getBoundingClientRect();
    const was = cardAt.current ?? now;
    cardAt.current = now;
    const dx = now.left - was.left;
    const dy = now.top - was.top;
    if (!dx && !dy) return;
    const next = new DOMRect(at.current.x + dx, at.current.y + dy, at.current.width, at.current.height);
    at.current = next;
    if (inView(next, c)) setRect(next);
    else close();
  }, [version, gone, o, close]);
  if (gone) return null;
  return <PropEditor field={field} page={page} anchor={rect} onClose={close} />;
}

// A press on a value (or the "…") whose editor or menu is open closes it, as a press anywhere outside a popover
// does. The click that follows must not open it again, so the press remembers what it closed.
let closedByPress: Element | null = null;
const press = (e: React.MouseEvent<HTMLElement>) => {
  const el = e.currentTarget;
  closedByPress = el.hasAttribute('data-prop-open') || el.hasAttribute('data-menu-open') ? el : null;
};
const justClosed = (e: React.MouseEvent<HTMLElement>) => {
  const was = closedByPress === e.currentTarget;
  closedByPress = null;
  return was && e.detail !== 0; // a click made with the keyboard has no press before it
};

// ---------- values ----------

/** the direct child of `wrapper` that was clicked: one chip of a property with several values */
function chipAt(wrapper: Element, target: EventTarget): Element {
  let el = target as Element;
  while (el.parentElement && el !== wrapper && el.parentElement !== wrapper) el = el.parentElement;
  return el === wrapper ? (wrapper.firstElementChild ?? wrapper) : el;
}

/**
 * A card's property values. With `edit`, a click on one opens its editor there (a checkbox flips) instead of
 * opening the card. Linked pages, URLs and files stay links, formulas stay inert, and so does everything for a
 * read-only member (`edit` false) or a page whose own collection lacks the property.
 */
export function CardProps({ page, fields, edit }: { page: Page; fields: Field[]; edit: boolean }) {
  const own = edit ? app.store.collection(page.collectionId)?.fields : undefined;
  return (
    <>
      {fields.map((f) => {
        const value = <PropValue key={f.id} field={f} page={page} compact />;
        const click = cardPropClick(f, own);
        if ((click !== 'edit' && click !== 'toggle') || isEmpty(page.props?.[f.id])) return value;
        return (
          <span
            key={f.id}
            className="card-prop"
            title={f.label}
            onMouseDown={press}
            onClick={(e) => {
              e.stopPropagation(); // the card doesn't open
              if (justClosed(e)) return;
              if (click === 'toggle') toggleCheckbox(f, page);
              else openProp(page.id, f.id, e.currentTarget, chipAt(e.currentTarget, e.target));
            }}
          >
            {value}
          </span>
        );
      })}
    </>
  );
}

// ---------- the "…" ----------

function cardMenu(pageId: string, fields: Field[], anchor: HTMLElement, at: Element, focus?: HTMLElement): MenuItem[] {
  const page = app.store.page(pageId);
  const own = app.store.collection(page?.collectionId)?.fields;
  if (!page || !own) return [];
  return cardMenuFields(fields, own).map((shown) => {
    const f = own.find((x) => x.id === shown.id) ?? shown; // as the page's collection defines it
    const v = page.props?.[f.id];
    if (f.type === 'checkbox') return { id: f.id, label: f.label, icon: v ? 'ti-square-check' : 'ti-square', run: () => toggleCheckbox(f, page) };
    return { id: f.id, label: f.label, icon: f.icon ?? FIELD_ICONS[f.type], sub: menuValue(f, displayValues(f, v, app.store, app.members())) || undefined, run: () => openProp(pageId, f.id, anchor, at, focus) };
  });
}

/**
 * The "…" at the end of a card's title: a menu of the view's card properties, each opening its editor. It is how
 * a property with no value on the card gets one, and how a page link is changed (clicking the link follows it).
 * Shown on hover; always there on touch.
 */
export function CardMore({ page, fields, edit }: { page: Page; fields: Field[]; edit: boolean }) {
  if (!edit) return null;
  const own = app.store.collection(page.collectionId)?.fields;
  if (!fields.some((f) => cardPropClick(f, own))) return null;
  return (
    <span
      className="card-more"
      onMouseDown={press}
      onClick={(e) => {
        e.stopPropagation(); // the card doesn't open
        if (justClosed(e)) return;
        const anchor = e.currentTarget;
        const button = anchor.querySelector('button') ?? anchor;
        const items = cardMenu(page.id, fields, anchor, button, e.detail === 0 ? button : undefined);
        if (items.length) openMenu(button.getBoundingClientRect(), items, { target: anchor });
      }}
    >
      <button className="icon-btn" title="Edit properties" aria-label="Edit properties">
        <i aria-hidden="true" className="ti ti-dots" />
      </button>
    </span>
  );
}
