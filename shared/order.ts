// Fractional indexing (after rocicorp/fractional-indexing, without the integer part).
// Order keys are base-62 strings that never end in '0' and sort lexicographically.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;
const idx = (c: string) => DIGITS.indexOf(c);

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] || '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? idx(a[0]) : 0;
  const db = b !== null ? idx(b[0]) : BASE;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b && b.length > 1) return b.slice(0, 1);
  return DIGITS[da] + midpoint(a.slice(1), null);
}

const clean = (k: string | null | undefined) => (k ? k.replace(/0+$/, '') : '');

/** key strictly between a and b (null = unbounded). Tolerates bad input (a >= b). */
export function between(a: string | null | undefined, b: string | null | undefined): string {
  const lo = clean(a);
  const hi = b ? clean(b) : null;
  if (hi !== null && (hi === '' || lo >= hi)) return midpoint(lo, null);
  return midpoint(lo, hi);
}

/**
 * n increasing keys between a and b. A run is filled in from the middle, so its keys stay a few characters long;
 * each after the last, they would grow by one every few lines, and a pasted file would be mostly keys.
 */
export function spread(a: string | null, b: string | null, n: number): string[] {
  if (n < 1) return [];
  const before = Math.floor((n - 1) / 2);
  const middle = between(a, b);
  return [...spread(a, middle, before), middle, ...spread(middle, b, n - 1 - before)];
}

/**
 * Keys that put items in the order given while changing as few as possible: the longest run already in order keeps
 * its own, and the rest go between. Anything else among them, such as a line someone added, stays where it is.
 */
export function placed(orders: (string | null | undefined)[]): string[] {
  // longest strictly increasing subsequence: `ends[n]` is where the best run of n + 1 ends
  const ends: number[] = [];
  const before: number[] = [];
  orders.forEach((order, i) => {
    if (!order) return;
    let lo = 0, hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (orders[ends[mid]]! < order) lo = mid + 1;
      else hi = mid;
    }
    before[i] = lo ? ends[lo - 1] : -1;
    ends[lo] = i;
  });
  const keep = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]) keep.add(i);
  const out: string[] = [];
  let gap = 0;
  let last: string | null = null;
  const fill = (next: string | null) => {
    out.push(...spread(last, next, gap));
    gap = 0;
  };
  orders.forEach((order, i) => {
    if (!keep.has(i)) return void gap++;
    fill(order!);
    out.push((last = order!));
  });
  fill(null);
  return out;
}

export const compareOrder = (x: { order: string; id: string }, y: { order: string; id: string }) =>
  x.order < y.order ? -1 : x.order > y.order ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
