import { describe, it, expect } from 'vitest';
import { between, placed, spread } from '../shared/order';

describe('fractional order', () => {
  it('generates keys between bounds', () => {
    const a = between(null, null);
    const b = between(a, null);
    const c = between(a, b);
    expect(a < c && c < b).toBe(true);
    const d = between(null, a);
    expect(d < a).toBe(true);
  });
  it('handles many inserts at the front and back', () => {
    let lo: string | null = null;
    let hi: string | null = null;
    const keys: string[] = [];
    let first = between(null, null);
    keys.push(first);
    lo = first; hi = first;
    for (let i = 0; i < 500; i++) { hi = between(hi, null); keys.push(hi); }
    for (let i = 0; i < 500; i++) { lo = between(null, lo); keys.unshift(lo); }
    const sorted = [...keys].sort();
    expect(sorted).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('repeated bisection stays ordered', () => {
    let a = between(null, null), b = between(a, null);
    for (let i = 0; i < 200; i++) { const m = between(a, b); expect(a < m && m < b).toBe(true); if (i % 2) a = m; else b = m; }
  });
  it('spread produces increasing keys', () => {
    const ks = spread(null, null, 50);
    expect([...ks].sort()).toEqual(ks);
  });
  it('spreads thousands of keys between two neighbours without them growing long', () => {
    const lo = between(null, null), hi = between(lo, null);
    for (const [a, b] of [[null, null], [lo, null], [null, lo], [lo, hi]] as const) {
      const ks = spread(a, b, 5000);
      expect(ks).toHaveLength(5000);
      expect(ks.every((k, i) => k > (i ? ks[i - 1] : a ?? '') && (b === null || k < b))).toBe(true);
      expect(Math.max(...ks.map((k) => k.length))).toBeLessThan(20);
    }
    expect(spread(lo, hi, 0)).toEqual([]);
  });
  it('places items by moving as few as possible', () => {
    const [a, b, c, d] = spread(null, null, 4);
    expect(placed([a, b, c, d])).toEqual([a, b, c, d]);
    expect(placed([a, b, c, null]).slice(0, 3)).toEqual([a, b, c]);
    expect(placed([d, a, b, c]).slice(1)).toEqual([a, b, c]);
    expect(placed([])).toEqual([]);
    for (let n = 0; n < 500; n++) {
      const had = Array.from({ length: 8 }, () => [a, b, c, d, null][Math.floor(Math.random() * 5)]);
      const now = placed(had);
      expect(now).toHaveLength(8);
      expect(now.every((k, i) => !i || now[i - 1] < k)).toBe(true);
    }
  });
});
