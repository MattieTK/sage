// @vitest-environment happy-dom
// A table on a page is changed in its cells: selecting, typing, moving, pasting, undoing, and someone else's changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { $getSelection, $isRangeSelection, FORMAT_TEXT_COMMAND, getNearestEditorFromDOMNode, KEY_ENTER_COMMAND, KEY_ESCAPE_COMMAND, KEY_TAB_COMMAND, PASTE_COMMAND } from 'lexical';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { handleSelectionKey } from '../src/ui/outliner/commands';
import { Outliner } from '../src/ui/outliner/Outliner';
import { insertTable, tableControl } from '../src/ui/outliner/tableControl';
import { isMac } from '../src/ui/util';

const key = 'test:table';
const MOD = isMac ? { metaKey: true } : { ctrlKey: true };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const TABLE = '| Item | Cost |\n| --- | --- |\n| Tea | 3 |\n| Milk | 0 |';
let pageId: string;
let host: HTMLDivElement;
let root: Root;
let id: string;

beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
  const collection = app.ws.createCollection({ name: 'Notes' });
  pageId = app.ws.createPage({ collectionId: collection.id, title: 'Tables' }).id;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  app.ui.update({ selection: null, editing: null });
});

async function open(text = TABLE, patch: { type?: 'code'; lang?: string } = {}) {
  app.ws.createBlock({ pageId }, { text: 'above' });
  id = app.ws.createBlock({ pageId }, { text, ...patch }).id;
  app.ws.createBlock({ pageId }, { text: 'below' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
}
const cell = (row: number, col: number) => host.querySelector('table')!.rows[row].cells[col];
const text = () => app.store.block(id)?.text;
const rows = () => text()!.split('\n').filter((_, i) => i !== 1);
const at = () => app.ui.get().editing?.cell;
const select = (row: number, col: number, to?: { row: number; col: number }) => act(async () => tableControl(key, id)!.select(row, col, to));
const press = (k: string, init: KeyboardEventInit = {}) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })));
const mouse = (el: Element, type: string, init: MouseEventInit = {}) => act(async () => void el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init })));
const click = async (el: Element, init: MouseEventInit = {}) => (await mouse(el, 'mousedown', init), await mouse(el, 'mouseup', init));
const editor = () => getNearestEditorFromDOMNode(host.querySelector<HTMLElement>('.cell.lex')!)!;
const type = (value: string) => act(async () => editor().update(() => {
  const s = $getSelection();
  if ($isRangeSelection(s)) s.insertText(value);
}));
const send = (command: typeof KEY_ENTER_COMMAND | typeof KEY_TAB_COMMAND | typeof KEY_ESCAPE_COMMAND, k: string, init: KeyboardEventInit = {}) =>
  act(async () => void editor().dispatchCommand(command as typeof KEY_TAB_COMMAND, new KeyboardEvent('keydown', { key: k, ...init })));
const clipboard = (value: string) => {
  const data = new DataTransfer();
  data.setData('text/plain', value);
  return data;
};
const paste = (value: string) => act(async () => {
  const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData?: DataTransfer };
  e.clipboardData = clipboard(value);
  document.activeElement!.dispatchEvent(e);
});

describe('selecting and editing', () => {
  it('selects a cell on a click, edits it on the next, and never shows the Markdown', async () => {
    await open();
    await click(cell(1, 0));
    expect(at()).toEqual({ row: 1, col: 0 });
    expect(document.activeElement).toBe(cell(1, 0));
    expect(host.querySelector('.lex')).toBeNull();
    await click(cell(1, 0));
    expect(at()).toMatchObject({ row: 1, col: 0, typing: true });
    expect(host.querySelectorAll('.lex')).toHaveLength(1);
    expect(cell(1, 0).textContent).toBe('Tea');
    await type('!');
    expect(rows()[1]).toBe('| Tea! | 3 |');
    expect(host.textContent).not.toContain('|');
  });

  it('replaces the cell with what’s typed, and undoes it to the selected cell', async () => {
    await open();
    await select(1, 1);
    await press('4');
    await type('2');
    expect(rows()[1]).toBe('| Tea | 42 |');
    await act(async () => void app.undo());
    expect(text()).toBe(TABLE);
    expect(at()).toMatchObject({ row: 1, col: 1 });
    expect(at()!.typing).toBeFalsy();
    await act(async () => void app.redo());
    expect(rows()[1]).toBe('| Tea | 42 |');
  });

  it('opens empty for a composed character and keeps the cell if nothing comes', async () => {
    await open();
    await select(1, 0);
    await press('Dead');
    expect(at()).toMatchObject({ typing: true });
    expect(document.activeElement).toBe(host.querySelector('.cell.lex'));
    expect(cell(1, 0).textContent).toBe('');
    await send(KEY_ESCAPE_COMMAND, 'Escape');
    expect(text()).toBe(TABLE);
    expect(cell(1, 0).textContent).toBe('Tea');
  });

  it('goes down on Enter, along on Tab, and makes a row after the last cell', async () => {
    await open();
    await select(1, 1);
    await press('Enter');
    await send(KEY_ENTER_COMMAND, 'Enter');
    expect(at()).toEqual({ row: 2, col: 1 });
    await press('Tab', { shiftKey: true });
    expect(at()).toEqual({ row: 2, col: 0 });
    await press('Enter');
    await send(KEY_TAB_COMMAND, 'Tab');
    expect(at()).toEqual({ row: 2, col: 1 });
    await press('Tab');
    expect(at()).toEqual({ row: 3, col: 0 });
    expect(rows()).toHaveLength(4);
  });

  it('goes back a step at a time on Escape: the cell, then the table’s line, then in again', async () => {
    await open();
    await select(1, 0);
    await press('F2');
    await send(KEY_ESCAPE_COMMAND, 'Escape');
    expect(at()).toEqual({ row: 1, col: 0 });
    await press('Escape');
    expect(app.ui.get().selection?.ids).toEqual([id]);
    await act(async () => void handleSelectionKey(new KeyboardEvent('keydown', { key: 'Enter' })));
    expect(at()).toEqual({ row: 0, col: 0 });
  });

  it('keeps links and formats made in a cell, and a line break', async () => {
    await open();
    await select(1, 0);
    await press('x');
    await type(' **b** [[Plan|p]]');
    await act(async () => void editor().dispatchCommand(FORMAT_TEXT_COMMAND, 'bold'));
    await act(async () => editor().update(() => {
      const s = $getSelection();
      if ($isRangeSelection(s)) s.insertLineBreak();
    }));
    await type('two');
    expect(rows()[1]).toMatch(/^\| x \*\*b\*\* \[\[Plan\\\|p\]\]<br>(\*\*)?two(\*\*)? \| 3 \|$/);
  });
});

describe('moving about', () => {
  it('goes through the cells and out to the lines around', async () => {
    await open();
    const lines = app.store.flatten(pageId).map((r) => r.block.id);
    await select(0, 1);
    await press('ArrowDown');
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(at()).toEqual({ row: 1, col: 0 });
    await press('ArrowDown', MOD);
    expect(at()).toEqual({ row: 2, col: 0 });
    await press('ArrowDown');
    expect(app.ui.get().editing).toMatchObject({ blockId: lines[2] });
    await select(0, 0);
    await press('ArrowUp');
    expect(app.ui.get().editing).toMatchObject({ blockId: lines[0] });
  });

  it('comes in at the nearer end from another line', async () => {
    await open();
    await act(async () => app.edit(key, id, 0));
    expect(at()).toEqual({ row: 0, col: 0 });
    await act(async () => app.edit(key, id, -1));
    expect(at()).toEqual({ row: 2, col: 1 });
  });

  it('makes a line below when there’s none to go to', async () => {
    await open();
    app.ws.deleteBlock(app.store.flatten(pageId)[2].block.id);
    await select(2, 0);
    await press('ArrowDown');
    expect(app.store.flatten(pageId)).toHaveLength(3);
    expect(at()).toBeUndefined();
  });

  it('is never joined to the lines around it', async () => {
    await open();
    const { mergeBackward, mergeForward } = await import('../src/ui/outliner/commands');
    const [above, , below] = app.store.flatten(pageId).map((r) => r.block);
    await act(async () => mergeBackward(key, below));
    await act(async () => mergeForward(key, above));
    expect(app.store.flatten(pageId).map((r) => r.block.text)).toEqual(['above', TABLE, 'below']);
  });
});

describe('several cells', () => {
  it('are selected by dragging, ⇧-click and ⇧ with the arrows, and emptied together', async () => {
    await open();
    await mouse(cell(1, 0), 'mousedown');
    await mouse(cell(2, 1), 'mouseover', { buttons: 1 });
    await mouse(cell(2, 1), 'mouseup');
    expect(at()).toEqual({ row: 1, col: 0, toRow: 2, toCol: 1 });
    expect(host.querySelectorAll('.sel')).toHaveLength(4);
    await click(cell(0, 0));
    await click(cell(0, 1), { shiftKey: true });
    await press('ArrowDown', { shiftKey: true });
    expect(at()).toEqual({ row: 0, col: 0, toRow: 1, toCol: 1 });
    await press('Backspace');
    expect(rows()).toEqual(['|  |  |', '|  |  |', '| Milk | 0 |']);
    await act(async () => void app.undo());
    expect(text()).toBe(TABLE);
  });

  it('are pasted from the selected cell on, growing the table, in one step', async () => {
    await open();
    await select(2, 1);
    await paste('1\t2\n3\t4');
    expect(rows()).toEqual(['| Item | Cost |  |', '| Tea | 3 |', '| Milk | 1 | 2 |', '|  | 3 | 4 |']);
    expect(at()).toEqual({ row: 2, col: 1, toRow: 3, toCol: 2 });
    await act(async () => void app.undo());
    expect(text()).toBe(TABLE);
    await select(1, 0, { row: 2, col: 1 });
    await paste('x');
    expect(rows().slice(1)).toEqual(['| x | x |', '| x | x |']);
  });

  it('pasted into a cell being edited go in the table, and words go in the cell', async () => {
    await open();
    await act(async () => tableControl(key, id)!.type(1, 0));
    const into = (v: string) => act(async () => void editor().dispatchCommand(PASTE_COMMAND, new ClipboardEvent('paste', { clipboardData: clipboard(v) })));
    await into(' and\nbiscuits');
    expect(rows()[1]).toBe('| Tea and<br>biscuits | 3 |');
    await into('a\tb');
    expect(rows()[1]).toBe('| a | b |');
    expect(at()!.typing).toBeFalsy();
  });

  it('are copied as cells', async () => {
    await open();
    const write = vi.fn(async () => {});
    vi.stubGlobal('ClipboardItem', class { constructor(readonly data: Record<string, Blob>) {} });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write, writeText: write } });
    await select(1, 0, { row: 2, col: 1 });
    await press('c', MOD);
    const item = (write.mock.calls as unknown as [[{ data: Record<string, Blob> }]][])[0][0][0];
    expect(await item.data['text/plain'].text()).toBe('Tea\t3\nMilk\t0');
    expect(await item.data['text/html'].text()).toContain('<td>Tea</td>');
    vi.unstubAllGlobals();
  });
});

describe('rows and columns', () => {
  const run = (name: string) => act(async () => {
    const find = (items: ReturnType<NonNullable<ReturnType<typeof tableControl>>['menu']>): (() => void) | undefined => {
      for (const i of items) {
        if (i.id === name) return i.run;
        const inner = i.submenu && find(i.submenu);
        if (inner) return inner;
      }
    };
    find(tableControl(key, id)!.menu())!();
  });

  it('are added, moved, aligned and deleted from the cell’s menu', async () => {
    await open();
    await select(1, 1);
    await run('right');
    expect(rows()[1]).toBe('| Tea | 3 |  |');
    expect(at()).toEqual({ row: 1, col: 2 });
    await run('delcol');
    expect(text()).toBe(TABLE);
    await run('down');
    expect(rows().slice(1)).toEqual(['| Milk | 0 |', '| Tea | 3 |']);
    expect(at()).toMatchObject({ row: 2, col: 1 });
    await press('ArrowUp', { shiftKey: true, ...MOD });
    expect(text()).toBe(TABLE);
    await run('align-right');
    expect(text()!.split('\n')[1]).toBe('| --- | --: |');
    await run('delrow');
    expect(rows()).toEqual(['| Item | Cost |', '| Milk | 0 |']);
  });

  it('delete the table, and undo brings it back', async () => {
    await open();
    await select(0, 0, { row: 2, col: 0 });
    await run('deltable');
    expect(text()).toBeUndefined();
    expect(app.store.flatten(pageId).map((r) => r.block.text)).toEqual(['above', 'below']);
    await act(async () => void app.undo());
    expect(text()).toBe(TABLE);
  });
});

describe('someone else changing the table', () => {
  const theirs = (change: (t: string) => string) => act(async () => app.ws.updateBlock(id, { text: change(text()!) }));

  it('doesn’t move what’s being typed to another row', async () => {
    await open();
    await act(async () => tableControl(key, id)!.type(2, 0));
    await type('!');
    await theirs((t) => t.replace('| Tea |', '| Jam | 5 |\n| Tea |'));
    expect(at()).toMatchObject({ row: 3, col: 0, typing: true });
    await type('?');
    expect(rows()).toEqual(['| Item | Cost |', '| Jam | 5 |', '| Tea | 3 |', '| Milk!? | 0 |']);
  });

  it('keeps a change to another cell', async () => {
    await open();
    await act(async () => tableControl(key, id)!.type(1, 0));
    await type('!');
    await theirs((t) => t.replace('| 0 |', '| 9 |'));
    await type('!');
    expect(rows().slice(1)).toEqual(['| Tea!! | 3 |', '| Milk | 9 |']);
  });

  it('stops the typing when the row is deleted', async () => {
    await open();
    await act(async () => tableControl(key, id)!.type(1, 0));
    await theirs((t) => t.replace('| Tea | 3 |\n', ''));
    expect(at()!.typing).toBeFalsy();
    expect(rows()).toEqual(['| Item | Cost |', '| Milk | 0 |']);
  });
});

describe('other tables', () => {
  it.each([
    ['csv', 'a,b\n1,2', 'a,b\n"x, y",2'],
    ['tsv', 'a\tb\n1\t2', 'a\tb\n"x, y"\t2'],
    ['table', '| a | b |\n| 1 | 2 |', '| a | b |\n| --- | --- |\n| x, y | 2 |'],
  ])('a %s block is edited in its cells and stays what it is', async (lang, source, after) => {
    await open(source, { type: 'code', lang });
    await select(1, 0);
    await press('x');
    await type(', y');
    expect(text()).toBe(after);
    expect(app.store.block(id)).toMatchObject({ type: 'code', lang });
  });

  it('a new one starts in its first cell: in an empty line, or under one with words', async () => {
    await open('');
    await act(async () => app.edit(key, id, 0));
    await act(async () => insertTable(key, id));
    expect(at()).toMatchObject({ row: 0, col: 0, typing: true });
    await type('Name');
    expect(rows()).toEqual(['| Name |  |  |', '|  |  |  |', '|  |  |  |']);
    const above = app.store.flatten(pageId)[0].block;
    await act(async () => insertTable(key, above.id));
    expect(app.store.flatten(pageId).map((r) => r.block.text.split('\n').length)).toEqual([1, 4, 4, 1]);
  });

  it('one typed by hand becomes a table once its line is left', async () => {
    await open('');
    await act(async () => app.edit(key, id, 0));
    const line = getNearestEditorFromDOMNode(host.querySelector<HTMLElement>('.content.lex')!)!;
    await act(async () => line.update(() => {
      const s = $getSelection();
      if ($isRangeSelection(s)) s.insertRawText('| a | b |\n|---|---|');
    }));
    expect(host.querySelector('.content.lex')).toBeTruthy();
    await act(async () => app.stopEditing());
    expect(host.querySelector('table')).toBeTruthy();
    await act(async () => app.edit(key, id, 0));
    expect(host.querySelector('.content.lex')).toBeNull();
    expect(at()).toEqual({ row: 0, col: 0 });
  });

  it('one that can’t be changed is only read', async () => {
    id = app.ws.createBlock({ pageId }, { text: TABLE }).id;
    await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key, readOnly: true })));
    await click(cell(1, 0));
    expect(app.ui.get().editing).toBeNull();
    expect(cell(1, 0).tabIndex).not.toBe(0);
  });
});
