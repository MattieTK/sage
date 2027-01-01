// How a board scrolls. The board fills its panel and scrolls sideways as a whole; each column scrolls its own
// cards under a header that stays put; a long column mounts only the cards near its viewport.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react';
import { defaultRangeExtractor, useVirtualizer, type Range, type VirtualItem } from '@tanstack/react-virtual';
import { app } from '../../client/app';
import { cx } from '../util';
import type { AddAt } from './boardAdd';
import { VIRTUAL_FROM, column, edgeSpeed, edges, recall, withKept, type BoardScroll as Memory, type ColumnScroll } from './boardScrollState';

type Sizes = VirtualItem;
const MemoryContext = createContext<Memory<Sizes> | null>(null);

/** a card's height before it has been measured: two lines of title and a row of properties, with its margin */
const CARD_ESTIMATE = 104;

/**
 * The board's frame: the columns in a row that scrolls sideways, and a fade at each edge that has more
 * columns past it. `id` names the board (collection and view) for its scroll memory.
 */
export function BoardScroll({ id, children, boardRef }: { id: string; children: ReactNode; boardRef?: RefObject<HTMLDivElement | null> }) {
  const [memory] = useState(() => recall<Sizes>(id, app.lastNavKind === 'history'));
  const el = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const update = () => {
    const b = el.current;
    if (!b) return;
    memory.left = b.scrollLeft;
    const next = edges(b.scrollLeft, b.clientWidth, b.scrollWidth);
    setMore((m) => (m.left === next.left && m.right === next.right ? m : next));
  };
  useLayoutEffect(() => {
    const b = el.current;
    if (!b) return;
    b.scrollLeft = memory.left;
    const ro = new ResizeObserver(update);
    ro.observe(b);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // columns come and go with the data (a new option, a filter) without the board's own box changing
  useLayoutEffect(update);
  const drag = useDragScroll(el);
  return (
    <div className={cx('board-wrap', more.left && 'more-left', more.right && 'more-right')}>
      <div
        className={cx('board', drag.scrolling && 'drag-scrolling')}
        ref={(n) => {
          el.current = n;
          // the board's own box, for whoever lays out its columns (a fold holds the folded column still)
          if (boardRef) boardRef.current = n;
        }}
        onScroll={update} onDragOver={drag.over} onDragLeave={drag.leave}>
        <MemoryContext.Provider value={memory}>{children}</MemoryContext.Provider>
      </div>
    </div>
  );
}

/**
 * A drag held near the board's left or right edge scrolls it sideways, to reach columns that are out of
 * view. Browsers do this by themselves only for the innermost box that scrolls under the pointer, which over
 * a long column is that column (up and down), never the board.
 */
function useDragScroll(el: RefObject<HTMLDivElement | null>) {
  const [scrolling, setScrolling] = useState(false);
  const s = useRef({ speed: 0, frame: 0, time: 0, seen: 0, at: 0 }).current;
  const stop = useCallback(() => {
    cancelAnimationFrame(s.frame);
    s.frame = s.speed = 0;
    setScrolling(false);
  }, [s]);
  const step = (now: number) => {
    const b = el.current;
    // a drag reports where it is several times a second, moving or not; silence means it's gone
    if (!b || !s.speed || now - s.seen > 1000) return stop();
    // where the browser is already scrolling the board (the pointer isn't over a column's own scroller),
    // leave it to that rather than adding to it
    if (Math.abs(b.scrollLeft - s.at) < 0.5) b.scrollLeft += (s.speed * Math.min(50, now - s.time)) / 1000;
    s.at = b.scrollLeft;
    s.time = now;
    s.frame = requestAnimationFrame(step);
  };
  useEffect(() => {
    window.addEventListener('dragend', stop, true);
    window.addEventListener('drop', stop, true);
    return () => {
      window.removeEventListener('dragend', stop, true);
      window.removeEventListener('drop', stop, true);
      stop();
    };
  }, [stop]);
  return {
    scrolling,
    over: (e: DragEvent) => {
      const b = e.currentTarget;
      const r = b.getBoundingClientRect();
      s.speed = edgeSpeed(e.clientX, r.left, r.right);
      s.seen = performance.now();
      if (!s.speed || s.frame) return;
      s.at = b.scrollLeft;
      s.time = s.seen;
      s.frame = requestAnimationFrame(step);
      setScrolling(true);
    },
    leave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) stop();
    },
  };
}

/**
 * A column's cards, in the box that scrolls them. A long column mounts only the cards near its viewport
 * (they differ in height, so each is measured as it shows). `keep` is the id of the card being dragged: it
 * stays mounted wherever its column is scrolled to, so the drag can end. `adding` is the end of the column
 * cards are being typed in at (the composer itself sits outside this box, above or below it): that end is
 * shown, and shown again after each card, so what was just typed is in view beside the composer.
 */
export function BoardCards<T extends { id: string }>({ column: id, items, keep, adding, children }: { column: string; items: T[]; keep?: string | null; adding?: AddAt | null; children: (item: T) => ReactNode }) {
  const board = useContext(MemoryContext);
  const [memory] = useState<ColumnScroll<Sizes>>(() => (board ? column(board, id) : { top: 0, sizes: [] }));
  const el = useRef<HTMLDivElement>(null);
  const virtual = items.length >= VIRTUAL_FROM;
  const kept = keep ? items.findIndex((x) => x.id === keep) : -1;
  const virt = useVirtualizer({
    enabled: virtual,
    count: items.length,
    getScrollElement: () => el.current,
    estimateSize: () => CARD_ESTIMATE,
    // heights are remembered by card, not by position: a card dropped into the column doesn't shift them
    getItemKey: useCallback((i: number) => items[i]?.id ?? i, [items]),
    rangeExtractor: useCallback((range: Range) => withKept(defaultRangeExtractor(range), kept), [kept]),
    overscan: 6,
    initialOffset: () => el.current?.scrollTop ?? memory.top,
    initialMeasurementsCache: memory.sizes,
  });
  // a board can have a column per person: the short columns far to either side wait until they're near
  const near = useNear(el, board, !virtual);
  const mounted = virtual || near || kept >= 0;
  useLayoutEffect(() => {
    if (el.current && mounted && memory.top) el.current.scrollTop = memory.top;
  }, [memory, mounted]);
  useLayoutEffect(
    () => () => {
      memory.sizes = virt.takeSnapshot();
    },
    [memory, virt],
  );
  useLayoutEffect(() => {
    const s = el.current;
    if (!s || !adding) return;
    if (adding === 'top') s.scrollTop = 0;
    else if (virtual) virt.scrollToEnd();
    else s.scrollTop = s.scrollHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding, items.length]);
  return (
    <div className="board-cards" ref={el} onScroll={(e) => mounted && (memory.top = e.currentTarget.scrollTop)}>
      {virtual ? (
        <div className="board-cards-space" style={{ height: virt.getTotalSize() }}>
          {virt.getVirtualItems().map((vi) => (
            <div key={vi.key} data-index={vi.index} ref={virt.measureElement} className="board-cards-row" style={{ transform: `translateY(${vi.start}px)` }}>
              {items[vi.index] && children(items[vi.index])}
            </div>
          ))}
        </div>
      ) : (
        mounted && items.map(children)
      )}
    </div>
  );
}

/**
 * Whether a column is within a board's width of what the board shows. It's worked out before the first
 * paint (from where the board is, or is about to be put back to), then kept current as the board scrolls.
 */
function useNear(el: RefObject<HTMLElement | null>, board: Memory<Sizes> | null, enabled: boolean) {
  const [near, setNear] = useState(false);
  useLayoutEffect(() => {
    const c = el.current;
    const root = c?.closest('.board');
    if (!enabled) return;
    if (!c || !root) return setNear(true);
    const b = root.getBoundingClientRect();
    const r = c.getBoundingClientRect();
    const x = r.left - b.left + root.scrollLeft;
    const left = board?.left ?? root.scrollLeft;
    setNear(x + r.width > left - b.width && x < left + 2 * b.width);
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root, rootMargin: '0px 100%' });
    io.observe(c);
    return () => io.disconnect();
  }, [el, board, enabled]);
  return near;
}
