// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { computeRowNumbers } from '../src/ui/outliner/Outliner';

const row = (parentId: string | null, depth: number, type: string) => ({ block: { parentId, type }, depth });

describe('computeRowNumbers', () => {
  it('resets a nested numbered list separated by a non-numbered sibling that has children', () => {
    const rows = [
      row(null, 0, 'heading'),
      row('sec', 1, 'numbered'),
      row('sec', 1, 'numbered'),
      row('sec', 1, 'text'),
      row('note', 2, 'text'),
      row('sec', 1, 'numbered'),
      row('sec', 1, 'numbered'),
    ];
    expect(computeRowNumbers(rows)).toEqual([undefined, 1, 2, undefined, undefined, 1, 2]);
  });

  it('continues a numbered list across nested children of an item', () => {
    const rows = [
      row(null, 0, 'numbered'),
      row('n1', 1, 'text'),
      row('n1', 1, 'numbered'),
      row('n1', 1, 'numbered'),
      row(null, 0, 'numbered'),
    ];
    expect(computeRowNumbers(rows)).toEqual([1, undefined, 1, 2, 2]);
  });

  it('resets a top-level numbered list separated by a bullet with children', () => {
    const rows = [
      row(null, 0, 'numbered'),
      row(null, 0, 'text'),
      row('b1', 1, 'text'),
      row(null, 0, 'numbered'),
    ];
    expect(computeRowNumbers(rows)).toEqual([1, undefined, undefined, 1]);
  });
});
