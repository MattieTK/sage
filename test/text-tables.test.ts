// A markdown table is a line of text the app draws as a table: how one is recognised, where it's split from the
// text around it, and that everything a line's text does (links, renames, ids, export) goes on working.
import { describe, expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { parseMarkdown } from '../shared/markdown';
import { copiedTable, mapTable, textTable } from '../shared/rich';
import { extractRefs, renamePageLinks } from '../shared/inline';
import { buildDeck } from '../shared/slides';
import { importObsidian } from '../shared/import/obsidian';

const TABLE = '| Item | Cost |\n| :-- | --: |\n| Tea | 3 |\n| Milk | 0 |';

function mk() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => []);
  const c = ws.createCollection({ name: 'Notes' });
  const page = (title: string, md = '') => {
    const p = ws.createPage({ collectionId: c.id, title });
    if (md) ws.insertMarkdown(p.id, md);
    return p.id;
  };
  const rows = (id: string) => store.flatten(id).map((r) => [r.depth, r.block.text]);
  return { store, ws, page, rows };
}

describe('a line that is a table', () => {
  it('reads the header, the rows and where each column goes', () => {
    expect(textTable(TABLE)).toMatchObject({ head: ['Item', 'Cost'], rows: [['Tea', '3'], ['Milk', '0']], align: ['left', 'right'], numeric: [false, true] });
    expect(textTable('| a | b |\n| - | :-: |')).toMatchObject({ head: ['a', 'b'], rows: [], align: [null, 'center'] });
  });

  it('takes rows without the outer pipes, and a dash as a value', () => {
    expect(textTable('a | b\n--- | ---\n- | 2')).toMatchObject({ head: ['a', 'b'], rows: [['-', '2']] });
    expect(textTable('| a | b |\n|---|---|\n| - | - |')!.rows).toEqual([['-', '-']]);
  });

  it('keeps an escaped pipe in its cell', () => {
    expect(textTable('| a | b |\n|---|---|\n| x \\| y | [[Plan\\|the plan]] |')!.rows).toEqual([['x | y', '[[Plan|the plan]]']]);
  });

  it.each([
    ['a sentence', 'either | or'],
    ['two lines with a bar', 'a | b\nc | d'],
    ['a rule with another number of columns', '| a | b |\n|---|'],
    ['text above the table', 'Costs\n' + TABLE],
    ['text below it', TABLE + '\nThat is all'],
    ['a rule alone', '|---|---|\n|---|---|'],
    ['nothing', ''],
  ])('leaves %s as text', (_, text) => expect(textTable(text)).toBeNull());

  it('changes each cell without letting a new pipe make a column', () => {
    expect(mapTable('| a | b |\n|---|--:|\n| x \\| y | 1 |', (c) => (c === 'a' ? 'p|q' : c))).toBe('| p\\|q | b |\n|---|--:|\n| x \\| y | 1 |');
  });
});

describe('cells copied from elsewhere', () => {
  const html = '<table><tr><td>x</td></tr></table>';
  it('become a table under their first row', () => {
    expect(copiedTable('Item\tCost\r\nTea\t3\r\n\t0\r\n', html)).toBe('| Item | Cost |\n| --- | --- |\n| Tea | 3 |\n|  | 0 |');
  });
  it('keep a quoted line break, a quote and a pipe inside their cell', () => {
    expect(copiedTable('a\tb\n"two\nlines"\t"say ""hi"""\n5" pipe\tx|y', html)).toBe('| a | b |\n| --- | --- |\n| two<br>lines | say "hi" |\n| 5" pipe | x\\|y |');
  });
  it('are only taken from a copied table: not tabbed text, nor a page with a table in it', () => {
    expect(copiedTable('a\n\tb\n\tc', '')).toBeNull();
    expect(copiedTable('Intro\nItem\tCost\nTea\t3', html)).toBeNull();
    expect(copiedTable('one\ttwo', html)).toBeNull();
  });
});

describe('a table in markdown', () => {
  it('is its own line when it follows a sentence without a blank line', () => {
    const { page, rows } = mk();
    expect(rows(page('A', 'Costs so far:\n' + TABLE + '\n\nThat is all'))).toEqual([[0, 'Costs so far:'], [0, TABLE], [0, 'That is all']]);
  });

  it('goes under the bullet it follows', () => {
    const { page, rows } = mk();
    const md = '- Costs:\n' + TABLE.replace(/^/gm, '  ') + '\n- Next';
    expect(rows(page('A', md))).toEqual([[0, 'Costs:'], [1, TABLE], [0, 'Next']]);
  });

  it('comes back the same from its own export, with ids or without', () => {
    const { ws, page, rows, store } = mk();
    const id = page('A', '- Parent\n' + TABLE.replace(/^/, '  - ').replace(/\n/g, '\n    ') + '\n- After');
    const before = rows(id);
    expect(before).toEqual([[0, 'Parent'], [1, TABLE], [0, 'After']]);
    expect(rows(page('B', ws.pageMarkdown(id, { frontmatter: false })))).toEqual(before);
    const ids = store.flatten(id).map((r) => r.block.id);
    ws.replaceContent(id, ws.pageMarkdown(id, { ids: true, frontmatter: false }).replace('| Tea | 3 |', '| Tea | 4 |'));
    expect(store.flatten(id).map((r) => r.block.id)).toEqual(ids);
    expect(rows(id)[1][1]).toBe(TABLE.replace('Tea | 3', 'Tea | 4'));
  });

  it('still lets a page be rewritten whose line already runs into a table', () => {
    const { ws, page, rows } = mk();
    const id = page('A');
    ws.createBlock({ pageId: id }, { text: 'Costs:\n' + TABLE });
    ws.replaceContent(id, ws.pageMarkdown(id, { ids: true, frontmatter: false }) + '\n- more');
    expect(rows(id)).toEqual([[0, 'Costs:\n' + TABLE], [0, 'more']]);
  });

  it('counts the links and tags in its cells, and follows a rename', () => {
    const { ws, store, page } = mk();
    const plan = page('Plan');
    const id = page('A', '| Page | Tag |\n|---|---|\n| [[Plan\\|the plan]] | #tea |\n| [[Plan]] | |');
    const line = store.flatten(id)[0].block;
    expect(extractRefs(line.text)).toMatchObject({ pages: ['Plan', 'Plan'], tags: ['tea'] });
    ws.updatePage(plan, { title: 'Launch' });
    expect(store.block(line.id)!.text).toContain('| [[Launch\\|the plan]] | #tea |\n| [[Launch]] |');
    expect(renamePageLinks('[[Plan|x]] [[Plans\\|x]]', 'Plan', 'Go')).toBe('[[Go|x]] [[Plans\\|x]]');
  });

  it('is a table on a slide', () => {
    const { store, page } = mk();
    const d = buildDeck(store, page('A', '# Costs\n\n' + TABLE + '\n\nafter'), {});
    expect(d.slides[1].lines.map((l) => l.table?.rows ?? l.text)).toEqual([[['Tea', '3'], ['Milk', '0']], 'after']);
  });

  it('has nothing in a parsed document but its text', () => {
    expect(parseMarkdown(TABLE).nodes).toEqual([{ id: undefined, text: TABLE, type: 'text', children: [] }]);
  });
});

it('arrives from Obsidian as a table, with a link’s own name inside its cell', async () => {
  const { ws, store } = mk();
  const file = (path: string, text: string) => ({ path, data: text });
  const entries = [file('Vault/N/Plan.md', 'x'), file('Vault/N/Costs.md', 'Before\n\n| Item | Page |\n| --- | --- |\n| Tea | [[Plan\\|the plan]] |\n')];
  await importObsidian(ws, entries as never, { uploadFile: async () => '' } as never);
  const p = store.pageByTitle('Costs')!;
  const table = store.flatten(p.id).map((r) => textTable(r.block.text)).find(Boolean)!;
  expect(table).toMatchObject({ head: ['Item', 'Page'] });
  expect(table.rows).toEqual([['Tea', '[[Plan|the plan]]']]);
});
