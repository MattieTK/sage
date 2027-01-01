// Sorting and filtering a table, and the cells comments are on being found again.
import { describe, expect, it } from 'vitest';
import { arrange, followCell, moved, readGrid, setCells, writeGrid, type Grid } from '../shared/grid';
import { choices, columnKind, filterColumn, hiddenRows, keepFilters, sortRows, toggled, withFilter } from '../shared/table-view';
import { anchorCell, cellName, findCell } from '../shared/cell-anchor';
import { shaped } from '../shared/shape';

const table = (...rows: string[][]): Grid => ({ rows, align: [] });
const first = (g: Grid, order: number[]) => order.slice(1).map((i) => g.rows[i][0]);
const col = (...values: string[]) => table(['Name'], ...values.map((v) => [v]));

describe('sorting', () => {
  it('puts numbers by size, however they’re written, and blanks last either way', () => {
    const g = col('1,200', '86', '', '£340', '-5');
    expect(columnKind(g, 0)).toBe('number');
    expect(first(g, sortRows(g, 0, false))).toEqual(['-5', '86', '£340', '1,200', '']);
    expect(first(g, sortRows(g, 0, true))).toEqual(['1,200', '£340', '86', '-5', '']);
  });
  it('puts dates in order, and takes only what has its year for one', () => {
    const g = col('12 Jan 2027', '@2026-12-30', '2027-01-02');
    expect(columnKind(g, 0)).toBe('date');
    expect(first(g, sortRows(g, 0, false))).toEqual(['@2026-12-30', '2027-01-02', '12 Jan 2027']);
    expect(columnKind(col('May', 'Friday'), 0)).toBe('text');
  });
  it('reads words as they read, not as they’re marked up, whatever their case', () => {
    const g = col('**beta**', 'Alpha', '[[Zed|aardvark]]', 'item 10', 'item 9');
    expect(first(g, sortRows(g, 0, false))).toEqual(['[[Zed|aardvark]]', 'Alpha', '**beta**', 'item 9', 'item 10']);
  });
  it('keeps equal rows in their order, so sorting by one column then another sorts by both', () => {
    const g = table(['a', 'b'], ['x', '2'], ['y', '1'], ['z', '2'], ['w', '1']);
    expect(first(g, sortRows(g, 1, false))).toEqual(['y', 'w', 'x', 'z']);
    expect(first(g, sortRows(g, 1, true))).toEqual(['x', 'z', 'y', 'w']);
  });
});

describe('filtering', () => {
  const g = table(['Job', 'Who', 'Cost', 'Due'], ['Worktop', 'Ada', '1,200', '2027-01-12'], ['Tiles', 'Grace', '340', '2027-01-20'], ['Paint', '**Ada**', '86', 'later'], ['Door', '', '', '']);
  const shown = (f: Parameters<typeof hiddenRows>[1]) => g.rows.filter((_, i) => i && !hiddenRows(g, f).has(i)).map((r) => r[0]);

  it('shows the values ticked, the words asked for, or a range', () => {
    expect(shown([{ head: 'Who', at: 1, is: ['Ada'] }])).toEqual(['Worktop', 'Paint']);
    expect(shown([{ head: 'Who', at: 1, not: ['Ada'] }])).toEqual(['Tiles', 'Door']);
    expect(shown([{ head: 'Job', at: 0, has: 'T' }])).toEqual(['Worktop', 'Tiles', 'Paint']);
    expect(shown([{ head: 'Cost', at: 2, min: '100', max: '1,200' }])).toEqual(['Worktop', 'Tiles']);
    expect(shown([{ head: 'Due', at: 3, min: '2027-01-15' }])).toEqual(['Tiles']);
    expect(shown([{ head: 'Who', at: 1, is: ['Ada'] }, { head: 'Cost', at: 2, max: '100' }])).toEqual(['Paint']);
  });
  it('goes by the column’s name, and hides nothing once that’s gone', () => {
    expect(filterColumn(g, { head: 'Cost', at: 0 })).toBe(2);
    expect(shown([{ head: 'Price', at: 2, min: '1' }])).toHaveLength(4);
  });
  it('lists the values left by the other filters, blank last', () => {
    expect(choices(g, null, 1)).toMatchObject([{ words: 'Ada', count: 2 }, { words: 'Grace', count: 1 }, { words: '', count: 1 }]);
    expect(choices(g, [{ head: 'Cost', at: 2, min: '100' }, { head: 'Who', at: 1, is: [] }], 1).map((c) => c.words)).toEqual(['Ada', 'Grace']);
  });
  it('is made by ticking, and dropped when it asks for nothing', () => {
    const off = withFilter(g, null, 1, toggled(undefined, 'Ada'));
    expect(off).toEqual([{ head: 'Who', at: 1, not: ['Ada'] }]);
    expect(withFilter(g, off, 1, toggled(off![0], 'Ada'))).toBeNull();
    const none = withFilter(g, null, 1, { is: [] });
    expect(withFilter(g, none, 1, toggled(none![0], 'Ada'))).toEqual([{ head: 'Who', at: 1, is: ['Ada'] }]);
    expect(withFilter(g, none, 1, null)).toBeNull();
  });
  it('goes with its column', () => {
    const f = [{ head: 'Who', at: 1, is: ['Ada'] }];
    expect(keepFilters(g, setCells(g, { row: 0, col: 1 }, [['Owner']]), f, {})).toEqual([{ head: 'Owner', at: 1, is: ['Ada'] }]);
    expect(keepFilters(g, arrange(g, { cols: [1, 0, 2, 3] })!, f, { cols: [1, 0, 2, 3] })).toEqual([{ head: 'Who', at: 0, is: ['Ada'] }]);
    expect(keepFilters(g, arrange(g, { cols: [0, 2, 3] })!, f, { cols: [0, 2, 3] })).toBeNull();
  });
  it('from anywhere else is put in shape, so it can’t break the page', () => {
    expect(shaped('block', 'x', 'filter', 'nonsense')).toBeNull();
    expect(shaped('block', 'x', 'filter', [{ head: 'a', at: 0, is: 'b' }, { head: 'c', at: 1 }])).toEqual([{ head: 'c', at: 1 }]);
    expect(shaped('comment', 'x', 'cell', { row: 'a' })).toBeNull();
  });
});

describe('a comment’s cell', () => {
  const g = table(['Job', 'Who', 'Cost'], ['Worktop', 'Ada', '1200'], ['Tiles', 'Ada', '340'], ['Paint', 'Grace', '86'], ['', '', '']);
  const at = { row: 2, col: 2 };
  const a = anchorCell(g, at);

  it('is found after sorting, moving, adding and editing', () => {
    for (const order of [{ rows: sortRows(g, 2, false) }, { rows: [0, -1, 2, 1, 3, 4] }, { cols: [2, -1, 0, 1] }]) expect(findCell(arrange(g, order)!, a)).toEqual(moved(order, at));
    expect(findCell(setCells(g, at, [['350']]), a)).toEqual(at);
    expect(findCell(setCells(g, { row: 0, col: 2 }, [['Price']]), a)).toEqual(at);
  });
  it('is gone with its row or column, and isn’t moved to another', () => {
    expect(findCell(arrange(g, { rows: [0, 1, 3, 4] })!, a)).toBeNull();
    expect(findCell(arrange(g, { cols: [0, 1] })!, a)).toBeNull();
  });
  it('stays in the header, and in an empty row', () => {
    const head = anchorCell(g, { row: 0, col: 1 });
    expect(findCell(arrange(g, { rows: sortRows(g, 0, true) })!, head)).toEqual({ row: 0, col: 1 });
    const blank = anchorCell(g, { row: 4, col: 0 });
    expect(findCell(arrange(g, { rows: [0, 4, 1, 2, 3] })!, blank)).toEqual({ row: 1, col: 0 });
  });
  it('is called by its row and column', () => {
    expect(cellName(a, g, at, (s) => s)).toBe('Tiles · Cost');
    expect(cellName(a, g, null, (s) => s)).toBe('Tiles · Cost');
    expect(cellName(anchorCell(g, { row: 4, col: 1 }), g, { row: 4, col: 1 }, (s) => s)).toBe('Row 4 · Who');
  });
});

it('a table is the same text after sorting there and back', () => {
  const b = { type: 'text', text: '| a | b |\n| --- | --: |\n| x | 1 |\n| y |\n| z | 3 |' };
  const g = readGrid(b)!;
  const there = arrange(g, { rows: sortRows(g, 0, true) })!;
  expect(writeGrid(b, arrange(there, { rows: sortRows(there, 0, false) })!)).toBe(writeGrid(b, g));
  expect(followCell(g, there, { row: 1, col: 0 })).toEqual({ row: 3, col: 0 });
});
