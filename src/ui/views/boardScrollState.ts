// The parts of a board's scrolling that need no browser: which edges have more columns past them, which
// rows a long column keeps mounted, and where each board was left.

/** a long column mounts only the cards near its viewport; shorter ones are cheap enough to mount whole */
export const VIRTUAL_FROM = 40;

/** which sides of a sideways-scrolling box have more content past them (a pixel of slack for fractional widths) */
export function edges(scrollLeft: number, clientWidth: number, scrollWidth: number): { left: boolean; right: boolean } {
  return { left: scrollLeft > 1, right: scrollLeft + clientWidth < scrollWidth - 1 };
}

/**
 * The rows a virtual column mounts: the ones near its viewport, plus the card being dragged wherever it is.
 * A drag ends on the element it started on, so that element has to stay in the document until it's over.
 */
export function withKept(indexes: number[], kept: number): number[] {
  if (kept < 0 || indexes.includes(kept)) return indexes;
  const at = indexes.findIndex((i) => i > kept);
  return at < 0 ? [...indexes, kept] : [...indexes.slice(0, at), kept, ...indexes.slice(at)];
}

/** the strip at each side of a board where a held drag scrolls it; the fade over more columns is as wide */
export const EDGE_ZONE = 48;

/**
 * How fast a drag held at `x` scrolls a board that spans `left` to `right`, in pixels a second: nothing in
 * the middle, then faster the nearer the edge (negative towards the left).
 */
export function edgeSpeed(x: number, left: number, right: number, zone = EDGE_ZONE, max = 900): number {
  const z = Math.min(zone, (right - left) / 2);
  if (z <= 0) return 0;
  if (x < left + z) return -max * Math.min(1, (left + z - x) / z);
  if (x > right - z) return max * Math.min(1, (x - (right - z)) / z);
  return 0;
}

/** where a column was left, and the card heights measured so far (so the same cards are there on return) */
export interface ColumnScroll<TSizes = unknown> {
  top: number;
  sizes: TSizes[];
}
export interface BoardScroll<TSizes = unknown> {
  left: number;
  columns: Map<string, ColumnScroll<TSizes>>;
}

const boards = new Map<string, BoardScroll>();

/**
 * A board's scroll positions, by its collection and view. Going back to a board finds every column where it
 * was left, as the panel does for a page; opening it anew starts at the top. Asking twice gives the same
 * object (React asks twice in development), so a board always writes to the entry that is found later.
 */
export function recall<TSizes>(key: string, back: boolean): BoardScroll<TSizes> {
  let b = boards.get(key);
  if (!b) boards.set(key, (b = { left: 0, columns: new Map() }));
  else if (!back) {
    b.left = 0;
    b.columns.clear();
  }
  return b as BoardScroll<TSizes>;
}

export function column<TSizes>(board: BoardScroll<TSizes>, id: string): ColumnScroll<TSizes> {
  let c = board.columns.get(id);
  if (!c) board.columns.set(id, (c = { top: 0, sizes: [] }));
  return c;
}
