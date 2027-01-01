import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { matchScore } from '../../shared/jump';
import { createPortal } from 'react-dom';
import { Observable, useObservable } from '../client/observable';
import { cx } from './util';
import { useMedia, NARROW } from '../client/media';

export interface MenuItem {
  id: string;
  label?: ReactNode;
  icon?: string;
  sub?: ReactNode;
  /** keyboard shortcut; not shown on touch devices */
  kbd?: string;
  /** only offered where panels sit side by side (not on phones) */
  wideOnly?: boolean;
  desc?: ReactNode;
  danger?: boolean;
  head?: boolean;
  sep?: boolean;
  /** quieter than the rows around it: a page that's archived */
  dim?: boolean;
  run?: () => void;
  keep?: boolean;
  submenu?: MenuItem[];
  keywords?: string;
}

export const selectable = (items: MenuItem[]) => items.filter((i) => !i.head && !i.sep);

interface MenuListProps {
  items: MenuItem[];
  active: number;
  onActive?: (i: number) => void;
  onPick: (it: MenuItem) => void;
  opened?: string;
  onPoint?: (i: number, el: HTMLElement) => void;
  menuLabel?: string;
}

export function MenuList({ items, active, onActive, onPick, opened, onPoint, menuLabel }: MenuListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const sel = selectable(items);
  useEffect(() => {
    ref.current?.querySelector('.menu-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  let idx = -1;
  return (
    <div ref={ref} role={menuLabel ? 'menu' : undefined} aria-label={menuLabel}>
      {items.map((it) => {
        if (it.sep) return <div key={it.id} className="menu-sep" />;
        if (it.head) return <div key={it.id} className="menu-head">{it.label}</div>;
        idx++;
        const i = idx;
        return (
          <div
            key={it.id}
            role={menuLabel ? 'menuitem' : undefined}
            aria-label={menuLabel && typeof it.label === 'string' ? it.label : undefined}
            aria-haspopup={it.submenu ? 'menu' : undefined}
            aria-expanded={it.submenu ? opened === it.id : undefined}
            className={cx('menu-item', i === active && 'active', it.danger && 'danger', it.dim && 'dim')}
            // Opening the palette under a stationary pointer mustn't change what Enter runs.
            onMouseMove={(e) => {
              if (onPoint) onPoint(i, e.currentTarget);
              else if (i !== active) onActive?.(i);
            }}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              onPick(sel[i]);
            }}
          >
            {it.icon !== undefined && <i aria-hidden="true" className={cx('ti', it.icon)} />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', flexShrink: 1, minWidth: 0 }}>{it.label}</span>
            {it.desc && <span className="desc">{it.desc}</span>}
            {it.sub !== undefined && <span className="sub">{it.sub}</span>}
            {it.kbd && <span className="sub kbd-hint">{it.kbd}</span>}
            {it.submenu && <i className="ti ti-chevron-right menu-arrow" aria-hidden="true" />}
          </div>
        );
      })}
    </div>
  );
}

// Popovers form a stack: each gets an increasing sequence number at mount. A click inside a popover
// opened later (a child, e.g. autocomplete inside a settings panel) does not close its parents.
let popoverSeq = 0;

/**
 * A floating panel anchored at (x, y). On phones a dismissable popover (menus, pickers) becomes a bottom
 * sheet instead: anchoring next to a tap target leaves too little room, and a sheet stays reachable by
 * thumb and above the on-screen keyboard. Popovers without onClose (autocomplete) stay anchored.
 */
export function Popover({ x, y, children, onClose, onOutsideDown, width, anchorBottom, className, beside, stableTop }: { stableTop?: boolean; beside?: DOMRect; x: number; y: number; children: ReactNode; onClose?: () => void; onOutsideDown?: (e: MouseEvent) => void; width?: number; anchorBottom?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  if (!seq.current) seq.current = ++popoverSeq;
  const sheet = useMedia(NARROW) && !!onClose;
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight?: number }>({ left: x, top: y });
  // Which side of the anchor it opens on is decided once, when it opens there, and kept while its content
  // changes. Deciding again on every change made it jump across the anchor: up when a panel grew (a filter
  // rule added in View options), down when a list flipped above was narrowed by typing.
  const placed = useRef<{ x: number; y: number; above: boolean; top: number; clamp: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || sheet) return;
    const kept = placed.current && placed.current.x === x && placed.current.y === y ? placed.current : null;
    const r = el.getBoundingClientRect();
    let left = Math.min(x, window.innerWidth - r.width - 8);
    const room = window.innerHeight - 36;
    if (beside) {
      const right = beside.right + 2;
      const left = right + r.width <= window.innerWidth - 8 ? right : beside.left - r.width - 2;
      setPos({ left: Math.max(8, left), top: Math.max(8, Math.min(beside.top, room - r.height)) });
      return;
    }
    const above = kept ? kept.above : y + r.height > room;
    // A shrinking search result list must not pull the query away from the pointer.
    const top = stableTop && kept ? kept.top : above ? Math.max(8, (anchorBottom !== undefined ? anchorBottom : y) - r.height - 4) : y;
    // grown past the window since it opened below: it stays where it is and scrolls inside
    const clamp = !!kept && (!above || !!stableTop) && (kept.clamp || top + r.height > room);
    left = Math.max(8, left);
    placed.current = { x, y, above, top, clamp };
    setPos({ left, top, maxHeight: clamp ? Math.max(80, room - top) : undefined });
  }, [x, y, anchorBottom, children, sheet, beside, stableTop]);
  useEffect(() => {
    if (!onClose) return;
    const down = (e: MouseEvent) => {
      // A press can replace the sheet's contents before it reaches document.
      // Its original path still tells us which popover received the press.
      const path = e.composedPath();
      if (!ref.current || path.includes(ref.current)) return;
      const other = path.find((el): el is HTMLElement => el instanceof HTMLElement && el.matches('.popover, .sheet-backdrop'));
      if (other && Number(other.dataset.seq) > seq.current) return; // a child popover
      onOutsideDown?.(e);
      onClose();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', down), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', down);
    };
  }, [onClose]);
  if (sheet)
    return createPortal(
      <>
        <div className="sheet-backdrop" data-seq={seq.current} />
        <div ref={ref} className={cx('popover', 'sheet', className)} data-seq={seq.current}>
          {children}
        </div>
      </>,
      document.body,
    );
  return createPortal(
    <div ref={ref} className={cx('popover', className)} data-seq={seq.current} style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight, width: width && Math.min(width, window.innerWidth - 16) }}>
      {children}
    </div>,
    document.body,
  );
}

// ---------- global context menu ----------

interface OpenMenu { id: number; x: number; y: number; items: MenuItem[]; target?: Element }
let menuId = 0;
let closedTarget: { el: Element; at: number } | null = null;
export const menuState = new Observable<OpenMenu | null>(null);

/** Open the context menu at a point or under a rect. `target` is the thing it acts on (a line): it's marked
    (`data-menu-open`) while the menu is open, so it's clear what the menu is for. */
export function openMenu(e: { clientX: number; clientY: number } | DOMRect, items: MenuItem[], opts: { target?: Element | null } = {}) {
  const fromTrigger = !('clientX' in e) && !!opts.target;
  if (fromTrigger) {
    if (menuState.get()?.target === opts.target) {
      closedTarget = null;
      closeMenu();
      return;
    }
    if (closedTarget && closedTarget.el === opts.target && performance.now() - closedTarget.at < 400) {
      closedTarget = null;
      return;
    }
  }
  closedTarget = null;
  const x = 'clientX' in e ? e.clientX : e.left;
  const y = 'clientY' in e ? e.clientY : e.bottom + 4;
  menuState.set({ id: ++menuId, x, y, items, target: opts.target ?? undefined });
}

export function closeMenu() {
  menuState.set(null);
}

export function ContextMenuHost() {
  const m = useObservable(menuState);
  return m ? <ContextMenu key={m.id} menu={m} /> : null;
}

function visibleItems(items: MenuItem[], narrow: boolean): MenuItem[] {
  if (!narrow) return items;
  return items.filter(it => !it.wideOnly).map(it =>
    it.submenu ? { ...it, submenu: visibleItems(it.submenu, narrow) } : it);
}

// Search the actions themselves as well as their group, so "copy markdown"
// and "markdown" both reach the same command without opening Copy as.
export function searchMenu(items: MenuItem[], query: string): MenuItem[] {
  if (!query.trim()) return items;
  const results: { item: MenuItem; score: number }[] = [];
  for (const parent of selectable(items)) {
    const group = parent.submenu ? String(parent.label) : '';
    for (const item of parent.submenu ? selectable(parent.submenu) : [parent]) {
      const label = typeof item.label === 'string' ? item.label : '';
      const score = matchScore(query, label) || matchScore(query, [group, label, item.keywords].join(' '));
      if (score) results.push({ item: group ? { ...item, id: parent.id + '/' + item.id, sub: group, kbd: undefined } : item, score });
    }
  }
  return results.sort((a, b) => b.score - a.score).map(r => r.item);
}

function ContextMenu({ menu }: { menu: OpenMenu }) {
  const narrow = useMedia(NARROW);
  const items = visibleItems(menu.items, narrow);
  const searchable = items.some(it => it.submenu);
  const [query, setQuery] = useState('');
  const [typing, setTyping] = useState(false);
  const [active, setActive] = useState(0);
  const [child, setChild] = useState<{ index: number; anchor: DOMRect; active: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const hover = useRef<{ index: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const cancelHover = () => { clearTimeout(hover.current?.timer); hover.current = null; };
  const rows = searchMenu(items, query);
  const main = selectable(rows);
  const parent = child && main[child.index];
  const branch = parent?.submenu;
  const choices = branch ? selectable(branch) : main;

  useEffect(() => {
    menu.target?.setAttribute('data-menu-open', '');
    return () => {
      cancelHover();
      menu.target?.removeAttribute('data-menu-open');
    };
  }, [menu]);
  useEffect(() => {
    const resize = () => { cancelHover(); setChild(null); };
    window.addEventListener('resize', resize);
    const mo = new MutationObserver(() => {
      if (document.querySelector('.palette, .modal, dialog[open]')) closeMenu();
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    return () => {
      window.removeEventListener('resize', resize);
      mo.disconnect();
    };
  }, []);

  const drill = (index: number, el?: HTMLElement) => {
    cancelHover();
    const row = el ?? root.current?.querySelectorAll<HTMLElement>('.menu-item')[index];
    if (!row || !main[index]?.submenu) return;
    setActive(index);
    const rect = row.getBoundingClientRect();
    const panel = row.closest<HTMLElement>('.popover')!;
    const box = panel.getBoundingClientRect();
    const inset = panel.clientLeft + parseFloat(getComputedStyle(panel).paddingTop || '0');
    setChild({ index, anchor: new DOMRect(box.left, rect.top - inset, box.width, rect.height), active: 0 });
  };
  const pick = (it: MenuItem) => {
    cancelHover();
    if (it.submenu) return drill(main.indexOf(it));
    if (!it.keep) closeMenu();
    it.run?.();
  };
  const filter = (value: string) => {
    cancelHover();
    setChild(null);
    setActive(0);
    setQuery(value);
  };
  const point = (index: number, el: HTMLElement) => {
    if (narrow || hover.current?.index === index) return;
    cancelHover();
    if (child?.index === index) return;
    // Delay switching branches while crossing the parent on the way to a flyout.
    if (!child) setActive(index);
    if (child || main[index]?.submenu) {
      const timer = setTimeout(() => {
        hover.current = null;
        if (main[index]?.submenu) drill(index, el);
        else { setActive(index); setChild(null); }
      }, child ? 210 : 140);
      hover.current = { index, timer };
    }
  };
  const back = () => {
    cancelHover();
    if (query || typing) { filter(''); setTyping(false); }
    else if (child) setChild(null);
    else closeMenu();
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || document.querySelector('.palette, .modal, dialog[open]')) return;
      const index = child?.active ?? active;
      if (e.key === 'Escape') back();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const n = choices.length;
        const next = n ? (index + (e.key === 'ArrowUp' ? -1 : 1) + n) % n : 0;
        if (child) setChild({ ...child, active: next });
        else setActive(next);
      } else if (e.key === 'Enter') {
        if (choices[index]) pick(choices[index]);
      } else if (searchable && !typing && e.key === 'ArrowRight') {
        if (!child) drill(active);
      } else if (searchable && !typing && e.key === 'ArrowLeft') {
        if (child) setChild(null);
      } else if (searchable && !typing && e.key === 'Backspace') filter(query.slice(0, -1));
      else if (searchable && !typing && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) filter(query + e.key);
      else if (e.key === 'Tab') { closeMenu(); return; }
      else if (!searchable || typing || !['Delete', 'Home', 'End'].includes(e.key)) return;
      cancelHover();
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  const sub = child && branch && (
    <div className="menu-branch" key={parent.id} onMouseEnter={cancelHover}>
      {narrow && <button className="bare-btn menu-back" aria-label="Back to actions" onClick={back}><i className="ti ti-chevron-left" aria-hidden="true" />{parent.label}</button>}
      <MenuList menuLabel={String(parent.label)} items={branch} active={child.active} onActive={i => setChild({ ...child, active: i })} onPick={pick} />
    </div>
  );
  const onOutsideDown = (e: MouseEvent) => {
    if (e.button === 0 && menu.target && e.target instanceof Node && menu.target.contains(e.target)) {
      closedTarget = { el: menu.target, at: performance.now() };
    }
  };
  return (
    <>
      <Popover x={menu.x} y={menu.y} onClose={closeMenu} onOutsideDown={onOutsideDown} stableTop={searchable} className={cx('context-menu', searchable && 'action-menu')}>
        {narrow && sub ? sub : (
          <div ref={root} onMouseLeave={cancelHover}>
            {(query || typing) && (
              <div className="menu-query">
                <i className="ti ti-search" aria-hidden="true" />
                {typing ? <input aria-label="Search actions" autoFocus value={query} placeholder="Search actions" onChange={e => filter(e.target.value)} /> : <span>{query}</span>}
                <button className="icon-btn" aria-label="Clear search" onMouseDown={e => e.preventDefault()} onClick={back}><i className="ti ti-x" aria-hidden="true" /></button>
              </div>
            )}
            {narrow && searchable && !typing && !query && <button className="bare-btn menu-search" onClick={() => setTyping(true)}><i className="ti ti-search" aria-hidden="true" />Search actions</button>}
            <MenuList menuLabel="Actions" items={rows} active={active} opened={parent?.id} onPoint={searchable ? point : undefined} onActive={setActive} onPick={pick} />
            {!main.length && <div className="menu-empty" role="status">No matching actions</div>}
          </div>
        )}
      </Popover>
      {!narrow && sub && <Popover x={0} y={0} beside={child.anchor} className="context-menu action-menu menu-flyout">{sub}</Popover>}
    </>
  );
}
