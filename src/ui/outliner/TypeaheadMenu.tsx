// The list an editor menu ([[ (( # @ /) shows under the caret: rows, with a header above the first row of
// each section. Headers aren't rows, so the arrow keys never land on one.
import { useCallback, useLayoutEffect, useRef } from 'react';
import type { LexicalEditor } from 'lexical';
import { cx } from '../util';
import { NARROW, useMedia, visibleBottom } from '../../client/media';
import { typeaheadVisible } from './active';
import { placeMenu } from './typeahead';

export interface MenuRow {
  key: string;
  label: React.ReactNode;
  icon2: string | undefined;
  sub: React.ReactNode | undefined;
  /** the header above this row: it starts a section */
  head?: string;
  /** a rule above this row: it's an action, not one more of the rows before it */
  sep?: boolean;
  /** quieter than the rows around it: a page that's archived */
  dim?: boolean;
  setRefElement: (el: HTMLElement | null) => void;
}

/** how far the menu stays from the edges of what's visible */
const EDGE = 8;

export function TypeaheadMenu<R extends MenuRow>({ editor, anchor, rows, selectedIndex, onHover, onPick, showing }: { editor: LexicalEditor; anchor: HTMLElement; rows: R[]; /** true while the menu is on screen */ showing: React.MutableRefObject<boolean>; selectedIndex: number | null; onHover: (i: number) => void; onPick: (row: R) => void }) {
  // After every render: a query that stopped matching and matches again clears this without the menu going away.
  useLayoutEffect(() => {
    showing.current = true;
    return () => {
      showing.current = false;
    };
  });
  const ref = useRef<HTMLDivElement>(null);
  const side = useRef<'below' | 'above' | null>(null);
  const hovered = useRef(false);
  useLayoutEffect(() => {
    typeaheadVisible.set(true);
    return () => typeaheadVisible.set(false);
  }, []);
  // on a phone the menu docks above the editing bar (styles.css), wherever the caret is
  const docked = useMedia(NARROW);

  // Keep the menu on screen: above the line when there's no room under it, and no taller than the room it has.
  const place = useCallback(() => {
    const el = ref.current;
    // Lexical marks the anchor once it has put it at the caret; before that there's nothing to measure against
    if (!el || docked || !anchor.isConnected || anchor.id !== 'typeahead-menu') return;
    // measuring means letting go of the height limit for a moment, which would lose how far it's scrolled
    const scrolled = el.scrollTop;
    el.classList.remove('above');
    el.style.maxHeight = '';
    const r = el.getBoundingClientRect();
    const scroller = editor.getRootElement()?.closest('.panel-scroll');
    const bottom = Math.min(scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight, visibleBottom()) - EDGE;
    // Lexical itself moves the menu above the caret when the caret is far down a tall block; leave that alone
    const sel = window.getSelection();
    const caret = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
    const lifted = !!caret && caret.height > 0 && r.top < caret.top;
    if (lifted || (side.current !== 'above' && r.bottom <= bottom)) {
      side.current = lifted ? null : 'below';
      return;
    }
    el.classList.add('above');
    const above = el.getBoundingClientRect().bottom - EDGE;
    const p = placeMenu({ want: r.height, below: bottom - r.top, above, was: side.current });
    side.current = p.side;
    el.classList.toggle('above', p.side === 'above');
    if (p.max < r.height) el.style.maxHeight = p.max + 'px';
    el.scrollTop = scrolled;
  }, [editor, anchor, docked]);
  // when its rows change, and whenever Lexical moves the anchor (the first placing, scrolling, a resize)
  useLayoutEffect(place, [place, rows]);
  useLayoutEffect(() => {
    const moved = new MutationObserver(place);
    moved.observe(anchor, { attributes: true, attributeFilter: ['style', 'id'] });
    window.addEventListener('resize', place);
    return () => {
      moved.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor, place]);

  // moving onto a section's first row with the keyboard shows its header too
  useLayoutEffect(() => {
    if (hovered.current) {
      hovered.current = false;
      return;
    }
    const head = selectedIndex !== null && rows[selectedIndex]?.head ? ref.current?.querySelector('.menu-item.active')?.previousElementSibling : null;
    if (head?.classList.contains('menu-head')) head.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, rows]);

  return (
    <div ref={ref} className="typeahead popover" onMouseDown={(e) => e.preventDefault()}>
      {rows.map((o, i) => (
        <Row key={o.key} row={o} active={selectedIndex === i} onHover={() => ((hovered.current = selectedIndex !== i), onHover(i))} onPick={() => onPick(o)} />
      ))}
    </div>
  );
}

function Row<R extends MenuRow>({ row: o, active, onHover, onPick }: { row: R; active: boolean; onHover: () => void; onPick: () => void }) {
  return (
    <>
      {o.sep && <div className="menu-sep" />}
      {o.head && <div className="menu-head">{o.head}</div>}
      <div ref={(el) => o.setRefElement(el)} className={cx('menu-item', active && 'active', o.dim && 'dim')} onMouseEnter={onHover} onClick={onPick}>
        {o.icon2 !== undefined && <i aria-hidden="true" className={'ti ' + o.icon2} />}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.label}</span>
        {o.sub !== undefined && <span className="sub">{o.sub}</span>}
      </div>
    </>
  );
}
