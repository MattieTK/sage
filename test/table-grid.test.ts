// The cells of a table as they're changed: what's written back reads as the same cells, in Markdown, CSV and TSV.
import { describe, expect, it } from 'vitest';
import { alignColumns, cellAt, cellsToCsv, cellsToHtml, cellsToText, emptyTable, followCell, gridWidth, insertColumn, insertRow, pastedCells, readGrid, readTable, removeColumns, removeRows, setCells, shiftColumns, shiftRows, writeGrid, type Grid } from '../shared/grid';

const md = (text: string) => ({ type: 'text', text });
const TEXT = '| Item | Cost |\n| :-- | --: |\n| Tea | 3 |\n| Milk | 0 |';
const grid = () => readGrid(md(TEXT))!;

describe('a table read into cells and written back', () => {
  it('is the same Markdown', () => {
    expect(grid()).toEqual({ rows: [['Item', 'Cost'], ['Tea', '3'], ['Milk', '0']], align: ['left', 'right'] });
    expect(writeGrid(md(TEXT), grid())).toBe(TEXT);
  });

  it.each([
    ['text', undefined, TEXT],
    ['code', 'table', '| a | b |\n| 1 | 2 |'],
    ['code', 'table', 'a,b\n1,2'],
    ['code', 'table', 'a\tb\n1\t2'],
    ['code', 'csv', 'a,b\n1,2'],
    ['code', 'tsv', 'a\tb\n1\t2'],
  ])('keeps whatever is put in a cell: %s %s', (type, lang, text) => {
    const b = { type, lang, text };
    const values = ['x | y', 'two\nlines', 'a, b', '"quoted"', 'say "hi"', '-', '--', '', '[[Plan|the plan]]', 'a\\', '`code`', '| x |', '<b>', '"', '""'];
    for (const v of values)
      for (const row of [0, 1]) {
        // on its own, and beside other cells
        for (const start of [readGrid(b)!, { rows: [['a'], ['b']], align: [] } as Grid]) {
          const next = writeGrid(b, setCells(start, { row, col: 0 }, [[v]]));
          const back = readGrid({ ...b, text: next });
          expect(back && cellAt(back, { row, col: 0 }), JSON.stringify(next)).toBe(v);
          expect(back!.rows).toHaveLength(start.rows.length);
          expect(readTable({ ...b, text: next })!.head).toHaveLength(gridWidth(start));
        }
      }
  });

  it('drops the spaces around a cell, and tabs', () => {
    expect(readGrid(md(writeGrid(md(TEXT), setCells(grid(), { row: 1, col: 0 }, [['  a\tb ']]))))!.rows[1][0]).toBe('a b');
  });

  it('starts empty as a table with a header', () => {
    expect(readTable(md(emptyTable()))).toMatchObject({ head: ['', '', ''], rows: [['', '', ''], ['', '', '']] });
  });
});

describe('changing rows and columns', () => {
  it('adds what a paste needs', () => {
    const g = setCells(grid(), { row: 2, col: 1 }, [['1', '2'], ['3', '4']]);
    expect(g.rows).toEqual([['Item', 'Cost', ''], ['Tea', '3'], ['Milk', '1', '2'], ['', '3', '4']]);
    expect(readTable(md(writeGrid(md(TEXT), g)))!.rows).toEqual([['Tea', '3', ''], ['Milk', '1', '2'], ['', '3', '4']]);
  });

  it('inserts, removes and moves them, the alignment with its column', () => {
    expect(insertRow(grid(), 1).rows[1]).toEqual(['', '']);
    expect(insertColumn(grid(), 1)).toEqual({ rows: [['Item', '', 'Cost'], ['Tea', '', '3'], ['Milk', '', '0']], align: ['left', null, 'right'] });
    expect(removeColumns(grid(), 0, 0)).toEqual({ rows: [['Cost'], ['3'], ['0']], align: ['right'] });
    expect(removeColumns(grid(), 0, 1)).toBeNull();
    expect(removeRows(grid(), 0, 0)!.rows[0]).toEqual(['Tea', '3']);
    expect(removeRows(grid(), 0, 2)).toBeNull();
    expect(shiftRows(grid(), 1, 1, 1)!.rows).toEqual([['Item', 'Cost'], ['Milk', '0'], ['Tea', '3']]);
    expect(shiftRows(grid(), 1, 2, -1)!.rows).toEqual([['Tea', '3'], ['Milk', '0'], ['Item', 'Cost']]);
    expect(shiftRows(grid(), 2, 2, 1)).toBeNull();
    expect(shiftColumns(grid(), 0, 0, 1)).toEqual({ rows: [['Cost', 'Item'], ['3', 'Tea'], ['0', 'Milk']], align: ['right', 'left'] });
    expect(shiftColumns(grid(), 0, 0, -1)).toBeNull();
    expect(alignColumns(grid(), 0, 0, 'center').align).toEqual(['center', 'right']);
  });

  it('leaves short rows short, and the header as long as the table', () => {
    const g = readGrid(md('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |'))!;
    expect(gridWidth(g)).toBe(3);
    expect(insertColumn(g, 2).rows).toEqual([['a', 'b', '', ''], ['1'], ['1', '2', '', '3']]);
    expect(removeColumns(g, 2, 2)!.rows).toEqual([['a', 'b'], ['1'], ['1', '2']]);
  });
});

describe('a cell someone else’s change moves', () => {
  const at = (g: Grid, row: number, col: number, after: Grid) => followCell(g, after, { row, col });
  it('is found again', () => {
    const g = grid();
    expect(at(g, 2, 1, insertRow(g, 1))).toEqual({ row: 3, col: 1 });
    expect(at(g, 1, 1, insertRow(g, 3))).toEqual({ row: 1, col: 1 });
    expect(at(g, 1, 1, shiftRows(g, 1, 1, 1)!)).toEqual({ row: 2, col: 1 });
    expect(at(g, 2, 1, insertColumn(g, 0))).toEqual({ row: 2, col: 2 });
    expect(at(g, 2, 0, shiftColumns(g, 0, 0, 1)!)).toEqual({ row: 2, col: 1 });
    // the row above it goes while another cell of its own row changes
    expect(at(g, 2, 0, setCells(removeRows(g, 1, 1)!, { row: 1, col: 1 }, [['9']]))).toEqual({ row: 1, col: 0 });
  });
  it('stays where it is when only words changed', () => {
    const g = grid();
    expect(at(g, 1, 0, setCells(g, { row: 1, col: 0 }, [['Coffee']]))).toEqual({ row: 1, col: 0 });
  });
  it('is gone with its row or column', () => {
    const g = grid();
    expect(at(g, 1, 0, removeRows(g, 1, 1)!)).toBeNull();
    expect(at(g, 1, 0, removeColumns(g, 0, 0)!)).toBeNull();
  });
});

describe('cells on the clipboard', () => {
  it('go out as rows of tabs, CSV and an HTML table', () => {
    const rows = [['a', 'x\ty'], ['two\nlines', 'say "hi"'], ['', '']];
    expect(cellsToText(rows)).toBe('a\t"x\ty"\n"two\nlines"\t"say ""hi"""\n""\t');
    expect(cellsToCsv([['a,b', 'c']])).toBe('"a,b",c');
    expect(cellsToHtml([['a<b', 'c']])).toBe('<table><tr><td>a&lt;b</td><td>c</td></tr></table>');
    expect(pastedCells(cellsToText(rows.slice(1)))).toEqual(rows.slice(1));
  });
  it('come in from a Markdown table, rows of tabs, or lines', () => {
    expect(pastedCells(TEXT)).toEqual(grid().rows);
    expect(pastedCells('a\tb\r\n1\t2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
    expect(pastedCells('one\ntwo')).toEqual([['one'], ['two']]);
    expect(pastedCells('one')).toEqual([['one']]);
  });
});
