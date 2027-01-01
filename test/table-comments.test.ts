// @vitest-environment happy-dom
// Sorting, filtering and commenting in a table on a page: what's shown, what the edits touch, and comments keeping their cell.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { acceptSuggestion, addThread, threadCellName, threadOf } from '../shared/comments';
import { runTool } from '../shared/tools';
import { app } from '../src/client/app';
import { commentOnSelection, commentsUI } from '../src/ui/comments/state';
import { CommentsHost } from '../src/ui/comments/Comments';
import { selectable, type MenuItem } from '../src/ui/Menu';
import { blockMenu, Outliner } from '../src/ui/outliner/Outliner';
import { TableFilterHost } from '../src/ui/outliner/TableFilter';
import { filterOpen, tableControl } from '../src/ui/outliner/tableControl';
import { isMac } from '../src/ui/util';

const key = 'test:notes';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const TABLE = '| Job | Who | Cost |\n| --- | --- | --- |\n| Worktop | Ada | 1200 |\n| Tiles | Grace | 340 |\n| Paint | Ada | 86 |';
let pageId: string;
let host: HTMLDivElement;
let root: Root;
let id: string;

beforeEach(async () => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
  pageId = app.ws.createPage({ collectionId: app.ws.createCollection({ name: 'Notes' }).id, title: 'Tables' }).id;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  id = app.ws.createBlock({ pageId }, { text: TABLE }).id;
  app.ws.createBlock({ pageId }, { text: 'below' });
  await act(async () => root.render([createElement(Outliner, { key: 1, pageId, instanceKey: key, hang: true }), createElement(CommentsHost, { key: 2 }), createElement(TableFilterHost, { key: 3 })]));
});
afterEach(async () => {
  await act(async () => {
    commentsUI.set({ active: null, focus: null, draft: null, pop: null, resolved: [], open: {} });
    filterOpen.set(null);
  });
  await act(async () => root.unmount());
  host.remove();
  app.ui.update({ selection: null, editing: null });
  app.readOnly.set(false);
});

const control = () => tableControl(key, id)!;
const tr = () => [...host.querySelector('table')!.rows];
const jobs = () => app.store.block(id)!.text.split('\n').slice(2).map((l) => l.split('|')[1].trim());
const shown = () => tr().slice(1).filter((r) => !r.hidden).map((r) => r.cells[0].textContent);
const at = () => app.ui.get().editing?.cell;
const select = (row: number, col: number, to?: { row: number; col: number }) => act(async () => control().select(row, col, to));
const press = (k: string, init: KeyboardEventInit = {}) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })));
const flat = (items: MenuItem[]): MenuItem[] => selectable(items).flatMap((i) => [i, ...flat(i.submenu ?? [])]);
const pick = (label: string, items = control().menu()) => act(async () => flat(items).find((i) => i.label === label)!.run!());
const labels = () => flat(control().menu()).map((i) => i.label);
const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));

describe('sorting', () => {
  it('is in the cell’s and the column’s menu, moves the rows in one step to undo, and keeps the cell selected', async () => {
    await select(1, 2);
    await pick('Sort smallest first');
    expect(jobs()).toEqual(['Paint', 'Tiles', 'Worktop']);
    expect(at()).toMatchObject({ row: 3, col: 2 });
    await act(async () => void app.undo());
    expect(app.store.block(id)!.text).toBe(TABLE);
    await click(tr()[0].cells[0].querySelector('.col-menu')!);
    await pick('Sort Z to A', control().menu('col'));
    expect(jobs()).toEqual(['Worktop', 'Tiles', 'Paint']);
  });
});

describe('a filter', () => {
  const ada = () => act(async () => control().filter(1, { is: ['Ada'] }));

  it('leaves rows out of what’s shown and not out of the table, and comes off with undo', async () => {
    const touched = app.store.page(pageId)!.updatedAt;
    await select(1, 1);
    await pick('Show only “Ada”');
    expect(shown()).toEqual(['Worktop', 'Paint']);
    expect(app.store.block(id)!.text).toBe(TABLE);
    expect(app.store.page(pageId)!.updatedAt).toBe(touched);
    expect(host.querySelector('.table-foot')!.textContent).toContain('Showing 2 of 3 rows');
    expect(tr()[0].cells[1].querySelector('.col-menu.on')).not.toBeNull();
    await act(async () => void app.undo());
    expect(shown()).toHaveLength(3);
    expect(host.querySelector('.table-foot')).toBeNull();
  });

  it('is set by ticking values', async () => {
    await select(2, 1);
    await pick('Filter…');
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.table-filter input[type=checkbox]')];
    expect(boxes()).toHaveLength(2);
    expect(document.activeElement).toBe(document.querySelector('.table-filter input'));
    await act(async () => boxes()[0].click());
    expect(app.store.block(id)!.filter).toEqual([{ head: 'Who', at: 1, not: ['Ada'] }]);
    expect(shown()).toEqual(['Tiles']);
    expect(at()).toMatchObject({ row: 0, col: 1 });
  });

  it('is stepped over by the keyboard, and what’s hidden isn’t copied, emptied, pasted over or deleted', async () => {
    await ada();
    await select(1, 0);
    await press('ArrowDown');
    expect(at()).toMatchObject({ row: 3, col: 0 });
    await press('ArrowUp', { shiftKey: true });
    expect(at()).toMatchObject({ row: 3, toRow: 1 });
    await press('Delete');
    expect(jobs()).toEqual(['', 'Tiles', '']);
    const data = new DataTransfer();
    data.setData('text/plain', 'a\nb\nc');
    await act(async () => void control().paste(data));
    expect(jobs()).toEqual(['a', 'Tiles', 'b', 'c']);
    await select(1, 0, { row: 3, col: 0 });
    expect(labels()).toContain('Delete 2 rows');
    await pick('Delete 2 rows');
    expect(jobs()).toEqual(['Tiles', 'c']);
  });

  it('keeps a row being worked on in sight until the table is left', async () => {
    await ada();
    await select(3, 1);
    await act(async () => control().change((g) => ({ ...g, rows: g.rows.map((r, i) => (i === 3 ? ['Paint', 'Grace', '86'] : r)) })));
    await select(1, 1);
    expect(shown()).toEqual(['Worktop', 'Paint']);
    await act(async () => control().addRow(2));
    expect(shown()).toEqual(['Worktop', '', 'Paint']);
    await act(async () => app.stopEditing());
    expect(shown()).toEqual(['Worktop']);
  });

  it('follows its column when it’s renamed', async () => {
    await ada();
    await act(async () => control().change((g) => ({ ...g, rows: [['Job', 'Owner', 'Cost'], ...g.rows.slice(1)] })));
    expect(shown()).toEqual(['Worktop', 'Paint']);
  });

  it('applies for someone who can only read, who can look past it', async () => {
    await act(async () => {
      control().filter(1, { is: ['Ada'] });
      app.readOnly.set(true);
    });
    expect(shown()).toEqual(['Worktop', 'Paint']);
    await click(host.querySelector('.table-foot button')!);
    expect(shown()).toHaveLength(3);
  });
});

describe('comments', () => {
  const note = (cell: { row: number; col: number } | null, text = 'Hm') => act(async () => void addThread(app.ws, { blockId: id, cell, text }));
  const starts = () => app.store.threadStarts({ blockId: id });

  it('have no button beside a table, as other lines do', () => {
    expect(host.querySelector(`.row[data-id="${id}"] > .cmark`)).toBeNull();
    expect(host.querySelectorAll('.cmark')).toHaveLength(1);
    expect(host.querySelector('.cell-mark, .table-mark')).toBeNull();
  });

  it('start from the menu on a cell or the table, and open beside it', async () => {
    await select(2, 2);
    expect(labels()).toEqual(expect.arrayContaining(['Comment on cell', 'Comment on table']));
    await pick('Comment on cell');
    expect(commentsUI.get()).toMatchObject({ draft: { blockId: id, cell: { head: 'Cost', row: ['Tiles', 'Grace', '340'] } }, pop: { blockId: id } });
    expect(document.querySelector('.cpop')!.textContent).toContain('Tiles · Cost');
    expect(tr()[2].cells[2].className).toContain('noted');
    await act(async () => commentsUI.update({ draft: null, pop: null }));
    await pick('Comment on table');
    expect(commentsUI.get().draft).toMatchObject({ blockId: id, cell: null });
    await act(async () => commentsUI.update({ draft: null, pop: null }));
    await pick('Comment on table', blockMenu(app.store.block(id)!, key));
    expect(commentsUI.get().draft).toMatchObject({ blockId: id, cell: null });
  });

  it('start from the shortcut on the selected cell', async () => {
    await select(1, 1);
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', altKey: true, ...(isMac ? { metaKey: true } : { ctrlKey: true }) })));
    expect(commentsUI.get().draft?.cell).toMatchObject({ head: 'Who', at: [1, 1] });
    await act(async () => app.stopEditing());
    expect(commentOnSelection()).toBe(false);
  });

  it('are marked on their cell, or under the table, and the mark opens them', async () => {
    await note({ row: 1, col: 0 }, 'Oak?');
    await note(null, 'Is this all?');
    const mark = tr()[1].cells[0].querySelector('.cell-mark')!;
    expect(mark.getAttribute('title')).toContain('Oak?');
    await click(mark);
    expect(document.querySelector('.cpop')!.textContent).toContain('Oak?');
    expect(document.querySelector('.cpop')!.textContent).not.toContain('Is this all?');
    await click(host.querySelector('.table-mark')!);
    expect(document.querySelector('.cpop')!.textContent).toContain('Is this all?');
  });

  it('go with their cell through sorting, moving and rewriting it, and undo', async () => {
    await note({ row: 3, col: 2 });
    const on = () => {
      const { cell } = threadOf(app.store, starts()[0].id)!.anchor;
      return cell && tr()[cell.row].cells[cell.col].textContent;
    };
    await select(1, 0);
    await pick('Sort A to Z');
    expect(on()).toBe('86');
    await act(async () => control().addColumn(0));
    expect(on()).toBe('86');
    // every word it was known by goes, one at a time, until another row looks more like what it was
    const row = threadOf(app.store, starts()[0].id)!.anchor.cell!.row;
    for (const [col, word] of [[1, 'Varnish'], [2, 'Grace'], [3, '90']] as const) {
      await select(row, col);
      await act(async () => control().change((g) => ({ ...g, rows: g.rows.map((r, i) => (i === row ? r.map((c, j) => (j === col ? word : c)) : r)) })));
    }
    expect(on()).toBe('90');
    for (let i = 0; i < 5; i++) await act(async () => void app.undo());
    expect(app.store.block(id)!.text).toBe(TABLE);
    expect(on()).toBe('86');
  });

  it('stay with the table when their row is deleted, and return with it', async () => {
    await note({ row: 2, col: 2 });
    await select(2, 0);
    await pick('Delete row');
    const t = () => threadOf(app.store, starts()[0].id)!;
    expect(t().anchor).toEqual({ state: 'detached' });
    expect(threadCellName(t())).toBe('Tiles · Cost');
    expect(host.querySelector('.table-mark')).not.toBeNull();
    await act(async () => void app.undo());
    expect(t().anchor.cell).toEqual({ row: 2, col: 2 });
  });
});

describe('an agent', () => {
  const agent = () => new Workspace(app.store, new HLC('agent'), { id: 'agent:a:claude', name: 'Claude', isAgent: true } as never, () => {}, () => []);
  const comment = async (args: Record<string, unknown>) => (await runTool(agent(), 'add_comment', { block: id, text: 'Check this', ...args })) as unknown as Record<string, unknown>;

  it('comments on a cell by its row and column, or by words only one cell has', async () => {
    let out: unknown;
    await act(async () => void (out = await comment({ row: 'Tiles', column: 'Cost' })));
    expect(JSON.stringify(out)).toContain('Tiles');
    expect(threadOf(app.store, app.store.threadStarts({ blockId: id })[0].id)!.anchor.cell).toEqual({ row: 2, col: 2 });
    await act(async () => void (await comment({ quote: 'Paint' })));
    expect(threadOf(app.store, app.store.threadStarts({ blockId: id }).find((c) => c.quote)!.id)!.anchor).toMatchObject({ state: 'words', cell: { row: 3, col: 0 } });
  });

  it('suggests what one cell should say, and accepting changes only that cell', async () => {
    let t!: string;
    await act(async () => void (t = addThread(app.ws, { blockId: id, cell: { row: 2, col: 2 }, text: 'Quote', suggest: '**355**' }).id));
    await act(async () => app.ws.updateBlock(id, { text: TABLE.replace('1200', '1300') }));
    await act(async () => void acceptSuggestion(app.ws, t));
    expect(app.store.block(id)!.text).toBe(TABLE.replace('1200', '1300').replace('340', '**355**'));
    let stale!: string;
    await act(async () => void (stale = addThread(app.ws, { blockId: id, cell: { row: 1, col: 2 }, text: 'Quote', suggest: '9' }).id));
    await act(async () => app.ws.updateBlock(id, { text: app.store.block(id)!.text.replace('1300', '1400') }));
    expect(acceptSuggestion(app.ws, stale)).toBe(false);
  });
});
