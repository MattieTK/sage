// Text from another member, a page someone pasted or a plugin can be any length. Reading it mustn't take time or
// memory out of proportion to its size.
import { expect, it } from 'vitest';
import { parseDate } from '../shared/dates';
import { extractRefs, parseInline, plainText, renamePageLinks } from '../shared/inline';
import { parseQuery } from '../shared/query';
import { parseTable } from '../shared/rich';

const now = new Date(2026, 11, 26, 12);
/** generous for a slow machine, and far below what each of these once took */
const quick = <T>(fn: () => T): T => {
  const start = performance.now();
  const out = fn();
  expect(performance.now() - start).toBeLessThan(1000);
  return out;
};

it('reads dates with one time at either end, and nothing longer than a date', () => {
  expect(parseDate('tomorrow 3pm', now)).toMatchObject({ time: { from: 900 } });
  expect(parseDate('3pm tomorrow', now)).toMatchObject({ time: { from: 900 } });
  quick(() => parseDate('9 '.repeat(39) + 'x', now));
  expect(parseDate('tomorrow' + ' '.repeat(100), now)).toBeNull();
});

it('reads a line of unclosed brackets', () => {
  const src = '[['.repeat(20_000);
  expect(quick(() => parseInline(src)).length).toBeGreaterThan(0);
  expect(parseInline('[[A page]]')).toEqual([expect.objectContaining({ t: 'page', title: 'A page' })]);
});

it('reads a workspace’s worth of lines whose markup never ends', () => {
  for (const bit of ['[[a ', '**a ', '~~a ', '==a ', '*a ', ' _a', '[a ', '[a](', '#[[a ', '{{a ', '((aaaa ', '`` ', '[a]', '***a ', '\\\\*a ', 'http://.. ', '_', '__', '*', '~', '=', '*_', '[[', '#[[']) {
    for (const [size, lines] of [[2000, 50], [19_990, 5], [2_000_000, 1]]) {
      const src = '#tag ' + bit.repeat(size / bit.length);
      quick(() => {
        for (let i = 0; i < lines; i++) extractRefs(src);
      });
    }
  }
});

it('nests markup only so deep, however the line is written', () => {
  const runs = '#t ' + '_'.repeat(19_000);
  expect(extractRefs(runs).tags).toEqual(['t']);
  expect(plainText(parseInline(runs)).startsWith('#t ')).toBe(true);
});

it('keeps reading links after plenty of marks that never close', () => {
  for (const bit of ['calls _private_fn ', 'see *note ', '[x](url "title") ', 'a[0] = b * c ']) {
    expect(extractRefs(bit.repeat(19_000 / bit.length) + ' [[Page]]').pages).toEqual(['Page']);
  }
});

it('shows a line too long to read as it was written, and finds nothing in it', () => {
  const src = '**bold** [[Page]] ' + 'word '.repeat(5000);
  expect(parseInline(src)).toEqual([{ t: 'text', v: src, o: 0 }]);
  expect(renamePageLinks(src, 'Page', 'Other')).toBeNull();
  const long = '**bold** ' + 'a * b [1] '.repeat(1000) + '[[Page]]';
  expect(parseInline(long).filter((n) => n.t !== 'text').map((n) => n.t)).toEqual(['bold', 'page']);
});

it('fills short table rows out only so far', () => {
  const table = quick(() => parseTable('a,b\n' + ','.repeat(50_000) + '\n' + 'x,y\n'.repeat(20_000), 'csv'))!;
  expect(table.rows.reduce((n, r) => n + r.length, 0)).toBeLessThan(200_000);
  // a big table with nothing missing keeps every column
  expect(parseTable('1,2,3,4,5,6,7,8\n'.repeat(60_000), 'csv')!.rows[0]).toHaveLength(8);
  expect(parseTable('a,b\n1', 'csv')!.rows).toEqual([['1', '']]);
});

it('refuses a query no one would write', () => {
  expect(() => parseQuery('a '.repeat(3000))).toThrow(/too long/);
  expect(parseQuery('a b')).toBeTruthy();
});
