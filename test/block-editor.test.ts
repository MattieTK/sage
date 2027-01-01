// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { $getSelection, $isRangeSelection, getNearestEditorFromDOMNode, FORMAT_TEXT_COMMAND, KEY_ENTER_COMMAND, PASTE_COMMAND } from 'lexical';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { privateOutline } from '../src/client/private-outline';
import { handleSelectionKey, insertDivider, mergeBackward, mergeForward } from '../src/ui/outliner/commands';
import { $setCaretOffset } from '../src/ui/outliner/lexical/bridge';
import { Outliner } from '../src/ui/outliner/Outliner';
import { activeEditor } from '../src/ui/outliner/active';
import { indentCode } from '../src/ui/outliner/codeIndent';
import { isMac } from '../src/ui/util';

const key = 'test:editing';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let pageId: string;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
  const collection = app.ws.createCollection({ name: 'Notes' });
  pageId = app.ws.createPage({ collectionId: collection.id, title: 'Writing' }).id;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  app.ui.update({ selection: null, editing: null });
});

const lines = () => app.store.flatten(pageId).map(r => r.block.text);

async function edit(text: string, at: number, end = at) {
  const b = app.ws.createBlock({ pageId }, { text });
  app.edit(key, b.id, at, end);
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  return currentEditor();
}

function currentEditor() {
  const el = host.querySelector<HTMLElement>('.lex')!;
  expect(el).toBeTruthy();
  const editor = getNearestEditorFromDOMNode(el)!;
  return {
    el,
    type: (value: string) => act(async () => editor.update(() => {
      const s = $getSelection();
      if ($isRangeSelection(s)) s.insertText(value);
    })),
    // the last `n` characters before the caret, as Backspace takes them
    erase: (n: number) => act(async () => editor.update(() => {
      const s = $getSelection();
      if (!$isRangeSelection(s)) return;
      s.anchor.set(s.anchor.key, s.anchor.offset - n, 'text');
      s.removeText();
    })),
    move: (at: number) => act(async () => editor.update(() => $setCaretOffset(at))),
    format: (format: 'bold' | 'italic' | 'code') => act(async () => { editor.dispatchCommand(FORMAT_TEXT_COMMAND, format); }),
    enter: () => act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new KeyboardEvent('keydown', { key: 'Enter' })); }),
    paste: (value: string) => act(async () => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', value);
      editor.dispatchCommand(PASTE_COMMAND, new ClipboardEvent('paste', { clipboardData }));
    }),
  };
}

it('keeps one bold run when typing inside it and only splits the marks on Enter', async () => {
  const e = await edit('**abcd**', 2);
  await e.type('x');
  expect(lines()).toEqual(['**abxcd**']);
  await e.enter();
  expect(lines()).toEqual(['**abx**', '**cd**']);
});

it.each([[2, 5], [5, 2]])('Enter replaces the range from %i to %i in one undo step', async (a, f) => {
  const e = await edit('abXYZcd', a, f);
  await e.enter();
  expect(lines()).toEqual(['ab', 'cd']);
  await act(async () => { app.ws.undo(); });
  expect(lines()).toEqual(['abXYZcd']);
});

it('keeps a pasted parent in the active editor when typing continues', async () => {
  const e = await edit('', 0);
  await e.paste('- parent\n  - child');
  expect(e.el.textContent).toBe('parent');
  await e.type('!');
  expect(lines()).toEqual(['parent!', 'child']);
});

it.each([
  ['**abXYZcd**', 2, 5, ['**ab**', '**cd**']],
  ['ab[[Page|XYZ]]cd', 5, 2, ['ab', 'cd']],
  ['ab\nXYZcd', 2, 6, ['ab', 'cd']],
  ['XYZcd', 0, 3, ['', 'cd']],
  ['XYZ', 0, 3, ['', '']],
  ['a\ue000b', 2, 2, ['a\ue000', 'b']],
] as const)('splits %s at the selection without leaving extra markup', async (text, at, end, expected) => {
  const e = await edit(text, at, end);
  await e.enter();
  expect(lines()).toEqual(expected);
});

it('pastes plain text into the current format and continues typing there', async () => {
  const e = await edit('*abcd*', 2);
  await e.paste('xy');
  await e.type('!');
  expect(lines()).toEqual(['*abxy!cd*']);
});

it('replaces a fully selected line with a pasted outline and undoes it together', async () => {
  const e = await edit('**old**', 3, 0);
  await e.paste('- one\n- two');
  expect(lines()).toEqual(['one', 'two']);
  await act(async () => { app.ws.undo(); });
  expect(lines()).toEqual(['**old**']);
});

it('keeps the HTML when the first pasted block reuses the empty line', async () => {
  const e = await edit('', 0);
  await e.paste('~~~artifact Card\n<p>Hello</p>\n~~~');
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ type: 'artifact', text: 'Card', html: '<p>Hello</p>' });
});

it.each(['image', 'file', 'artifact'] as const)('keeps a %s intact when merging from either side', async type => {
  const first = app.ws.createBlock({ pageId }, { text: 'Before' });
  const media = app.ws.createBlock({ pageId }, { text: 'Card', type, ...(type === 'artifact' ? { html: '<p>Hello</p>' } : { url: '/files/card' }) });
  const last = app.ws.createBlock({ pageId }, { text: 'After' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  await act(async () => mergeForward(key, first));
  expect(lines()).toEqual(['Before', 'Card', 'After']);
  await act(async () => mergeBackward(key, media));
  expect(app.store.block(media.id)).toEqual(media);
  await act(async () => mergeBackward(key, last));
  expect(lines()).toEqual(['Before', 'Card', 'After']);
});

it('never merges independent query results as neighbouring lines', async () => {
  const first = app.ws.createBlock({ pageId }, { text: 'First match' });
  app.ws.createBlock({ pageId }, { text: 'Unrelated' });
  const last = app.ws.createBlock({ pageId }, { text: 'Second match' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key, only: [first.id, last.id] })));
  await act(async () => mergeForward(key, first));
  await act(async () => mergeBackward(key, last));
  expect(lines()).toEqual(['First match', 'Unrelated', 'Second match']);
});

it('does not delete an entire branch when Backspace hits its divider', async () => {
  const divider = app.ws.createBlock({ pageId }, { type: 'divider' });
  const child = app.ws.createBlock({ pageId, parentId: divider.id }, { text: 'Keep this' });
  app.ws.createBlock({ pageId, parentId: divider.id }, { text: 'And this' });
  app.ws.createBlock({ pageId }, { text: 'Following' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  await act(async () => mergeBackward(key, child));
  expect(lines()).toEqual(['Keep this', 'And this', 'Following']);
  expect(app.store.block(child.id)?.parentId).toBeNull();
  await act(async () => { app.ws.undo(); });
  expect(app.store.block(child.id)?.parentId).toBe(divider.id);
});

it('removes the divider instead of hiding the following line on forward delete', async () => {
  const before = app.ws.createBlock({ pageId }, { text: 'Above' });
  const divider = app.ws.createBlock({ pageId }, { type: 'divider' });
  const after = app.ws.createBlock({ pageId }, { text: 'Important note' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  await act(async () => mergeForward(key, divider));
  expect(app.store.flatten(pageId).map(r => [r.block.type, r.block.text])).toEqual([
    ['text', 'Above'],
    ['text', 'Important note'],
  ]);
  expect(app.store.block(after.id)?.text).toBe('Important note');
  await act(async () => { app.ws.undo(); });
  await act(async () => mergeForward(key, before));
  expect(app.store.flatten(pageId).map(r => [r.block.type, r.block.text])).toEqual([
    ['text', 'Above'],
    ['text', 'Important note'],
  ]);
});

it('keeps a divider\'s children when forward delete removes it, from it or from the line above', async () => {
  const before = app.ws.createBlock({ pageId }, { text: 'Above' });
  const divider = app.ws.createBlock({ pageId }, { type: 'divider' });
  const child = app.ws.createBlock({ pageId, parentId: divider.id }, { text: 'Keep this' });
  app.ws.createBlock({ pageId, parentId: divider.id }, { text: 'And this' });
  app.ws.createBlock({ pageId }, { text: 'Following' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  await act(async () => mergeForward(key, divider));
  expect(lines()).toEqual(['Above', 'Keep this', 'And this', 'Following']);
  expect(app.store.block(child.id)?.parentId).toBeNull();
  await act(async () => { app.ws.undo(); });
  expect(app.store.block(child.id)?.parentId).toBe(divider.id);
  await act(async () => mergeForward(key, before));
  expect(lines()).toEqual(['Above', 'Keep this', 'And this', 'Following']);
  expect(app.store.block(before.id)?.text).toBe('Above');
});

it('merges rather than deletes a divider that was typed into before the editor caught up', async () => {
  const divider = app.ws.createBlock({ pageId }, { type: 'divider' });
  app.ws.createBlock({ pageId }, { text: 'Next' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  // typing turns the divider into a text line in the store; the editor still holds the divider
  app.ws.updateBlock(divider.id, { type: 'text', text: 'Typed' });
  await act(async () => mergeForward(key, divider));
  expect(app.store.flatten(pageId).map(r => [r.block.type, r.block.text])).toEqual([['text', 'TypedNext']]);
});

it('never hides merged text in a divider that has text of its own', async () => {
  const divider = app.ws.createBlock({ pageId }, { type: 'divider', text: 'Old' });
  app.ws.createBlock({ pageId }, { text: 'Next' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  await act(async () => mergeForward(key, divider));
  expect(app.store.flatten(pageId).map(r => [r.block.type, r.block.text])).toEqual([['text', 'OldNext']]);
});

it('removes a divider on forward delete inside a personal agent page, not in the shared workspace', async () => {
  const sharedVersion = app.store.version;
  const { key, ws, pageId } = privateOutline('- Above', () => {});
  const above = ws.store.flatten(pageId)[0].block;
  const divider = ws.createBlock({ pageId }, { type: 'divider' });
  ws.createBlock({ pageId }, { text: 'Below' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key, workspace: ws })));
  await act(async () => mergeForward(key, divider));
  expect(ws.store.flatten(pageId).map(r => [r.block.type, r.block.text])).toEqual([['text', 'Above'], ['text', 'Below']]);
  await act(async () => { ws.undo(); });
  expect(ws.store.flatten(pageId).map(r => r.block.type)).toEqual(['text', 'divider', 'text']);
  await act(async () => mergeForward(key, above));
  expect(ws.store.flatten(pageId).map(r => [r.block.type, r.block.text])).toEqual([['text', 'Above'], ['text', 'Below']]);
  expect(app.store.version).toBe(sharedVersion);
});

it.each(['*', '**', '~~', '==', '`', '***', '**~~'])('rejoins a split %s run without inserting literal marks', async mark => {
  const text = 'left ' + mark + 'abcd' + [...mark].reverse().join('') + ' right';
  const e = await edit(text, 7);
  await e.enter();
  const [first, second] = app.store.flatten(pageId);
  await act(async () => mergeBackward(key, second.block));
  expect(lines()).toEqual([text]);
  await act(async () => { app.ws.undo(); });
  await act(async () => mergeForward(key, first.block));
  expect(lines()).toEqual([text]);
});

it('rejoins bold text split at a page link', async () => {
  const text = '**ab[[Page]]cd**';
  const e = await edit(text, 2);
  await e.enter();
  expect(lines()).toEqual(['**ab**', '**[[Page]]cd**']);
  await act(async () => mergeBackward(key, app.store.flatten(pageId)[1].block));
  expect(lines()).toEqual([text]);
});

it.each([4, 8])('keeps typing bold at offset %i beside a link inside bold text', async at => {
  const e = await edit('a **bc[[Page]]de** f', at);
  await e.type('x');
  expect(lines()).toEqual([at === 4 ? 'a **bcx[[Page]]de** f' : 'a **bc[[Page]]xde** f']);
});

it('does not strip literal punctuation when merging', async () => {
  const first = app.ws.createBlock({ pageId }, { text: '2 *' });
  app.ws.createBlock({ pageId }, { text: '* 3' });
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  await act(async () => mergeForward(key, first));
  expect(lines()).toEqual(['2 ** 3']);
});

it('replaces selected words with a multiline paragraph and leaves the caret before the suffix', async () => {
  const e = await edit('before OLD after', 7, 10);
  await e.paste('first\nsecond');
  await e.type('!');
  expect(lines()).toEqual(['before first\nsecond! after']);
});

it('keeps surrounding text and nesting when pasting a list over a partial selection', async () => {
  const e = await edit('before OLD after', 10, 7);
  await e.paste('- first\n  - child\n- last');
  expect(lines()).toEqual(['before first', 'child', 'last after']);
  const rows = app.store.flatten(pageId);
  expect(rows[1].block.parentId).toBe(rows[0].block.id);
  expect(app.ui.get().editing).toMatchObject({ blockId: rows[2].block.id, caret: 4 });
  await act(async () => { app.ws.undo(); });
  expect(lines()).toEqual(['before OLD after']);
});

it('splits the line around lines pasted between its words, as over a selection', async () => {
  const e = await edit('before after', 7);
  await e.paste('- first\n  - child\n- last');
  await currentEditor().type('!');
  expect(lines()).toEqual(['before first', 'child', 'last!after']);
  await undo();
  await undo();
  expect(lines()).toEqual(['before after']);
  expect(app.ui.get().editing).toMatchObject({ caret: 7 });
});

it('puts lines pasted at the start of a line above it, and at its end below it', async () => {
  const e = await edit('here', 0);
  const id = app.store.flatten(pageId)[0].block.id;
  await e.paste('- one\n- two');
  expect(lines()).toEqual(['one', 'two', 'here']);
  expect(app.store.flatten(pageId)[2].block.id).toBe(id);
  await currentEditor().move(4);
  await currentEditor().paste('- three\n- four');
  expect(lines()).toEqual(['one', 'two', 'here', 'three', 'four']);
});

it('keeps lines pasted into a live query out of it', async () => {
  const e = await edit('{{query @todo}} x', 10);
  await e.paste('- one\n- two');
  expect(lines()).toEqual(['{{query @todo}} x', 'one', 'two']);
});

it('shows what is pasted into the line a view is zoomed to, first under it', async () => {
  const b = app.ws.createBlock({ pageId }, { text: 'before after' });
  app.ws.createBlock({ pageId, parentId: b.id }, { text: 'child' });
  app.edit(key, b.id, 7);
  await act(async () => root.render(createElement(Outliner, { pageId, rootId: b.id, includeRoot: true, instanceKey: key })));
  await currentEditor().paste('- one\n  - under\n- two');
  expect(app.store.flatten(pageId).map((r) => [r.depth, r.block.text])).toEqual([[0, 'before one'], [1, 'under'], [1, 'twoafter'], [1, 'child']]);
});

const TABLE = '| Item | Cost |\n| --- | --- |\n| Tea | 3 |';

it('draws a pasted table and leaves the caret under it, in one undo step', async () => {
  const e = await edit('', 0);
  await e.paste(TABLE);
  expect(lines()).toEqual([TABLE, '']);
  expect([...host.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['Tea', '3']);
  expect(app.ui.get().editing?.blockId).toBe(app.store.flatten(pageId)[1].block.id);
  await undo();
  expect(lines()).toEqual(['']);
});

it('never joins a pasted table to the words around it', async () => {
  const e = await edit('before after', 7);
  await e.paste(TABLE);
  expect(lines()).toEqual(['before ', TABLE, 'after']);
});

it('pastes cells copied from a spreadsheet as a table, not as the picture beside them', async () => {
  await edit('', 0);
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', 'Item\tCost\nTea\t3\n');
  clipboardData.setData('text/html', '<table><tr><td>Item</td></tr></table>');
  clipboardData.items.add(new File(['x'], 'image.png', { type: 'image/png' }));
  await act(async () => { getNearestEditorFromDOMNode(host.querySelector<HTMLElement>('.lex')!)!.dispatchCommand(PASTE_COMMAND, new ClipboardEvent('paste', { clipboardData })); });
  expect(lines()).toEqual([TABLE, '']);
});

// The touch editing bar's buttons: they used to type over the selected words, and lose them.
const tap = (text: string) => act(async () => activeEditor.get()!.type(text));

it.each([[5, 16], [16, 5]])('makes selected words the link when [[ is tapped (%i to %i)', async (a, f) => {
  const e = await edit('meet Launch plan today', a, f);
  await tap('[[');
  expect(lines()).toEqual(['meet [[Launch plan]] today']);
  await e.type('!');
  expect(lines()).toEqual(['meet [[Launch plan]]! today']);
  await undo();
  await undo();
  expect(lines()).toEqual(['meet Launch plan today']);
});

it('leaves the spaces around selected words outside the link, and their style on it', async () => {
  await edit('a **bold words** b', 1, 13);
  await tap('[[');
  expect(lines()).toEqual(['a **[[bold words]]** b']);
});

it.each(['#', '@', '/'])('puts %s after the selected words rather than over them', async (text) => {
  await edit('meet Ada today', 5, 8);
  await tap(text);
  expect(lines()).toEqual([`meet Ada ${text} today`]);
});

it('puts [[ after a selection that already holds a link', async () => {
  await edit('see [[Plan]] now', 0, 8);
  await tap('[[');
  expect(lines()).toEqual(['see [[Plan]] [[ now']);
});

it('leaves the next character outside a pasted link', async () => {
  const e = await edit('Read here please', 5, 9);
  await e.paste('https://example.org');
  await e.type('!');
  expect(lines()).toEqual(['Read [here](https://example.org)! please']);
});

it('keeps a pasted code fence separate from both ends of a selection', async () => {
  const e = await edit('before OLD after', 7, 10);
  await e.paste('~~~js\nconst x = 1;\n~~~');
  expect(lines()).toEqual(['before ', 'const x = 1;', ' after']);
  expect(app.store.flatten(pageId)[1].block).toMatchObject({ type: 'code', lang: 'js' });
  expect(app.ui.get().editing?.caret).toBe(0);
});

const undo = () => act(async () => { expect(app.undo()).toBe(true); });
const redo = () => act(async () => { expect(app.redo()).toBe(true); });

it('puts the caret back at the split when undo removes the active line', async () => {
  const e = await edit('**abcd**', 2);
  await e.enter();
  await undo();
  expect(lines()).toEqual(['**abcd**']);
  await currentEditor().type('x');
  expect(lines()).toEqual(['**abxcd**']);
});

it('undo restores the selected words and redo moves to the new line', async () => {
  const e = await edit('abXYZcd', 5, 2);
  await e.enter();
  await undo();
  expect(app.ui.get().editing).toMatchObject({ caret: 5, focus: 2 });
  await redo();
  await currentEditor().type('x');
  expect(lines()).toEqual(['ab', 'xcd']);
});

it('undo takes back one Enter at a time even during fast typing', async () => {
  const e = await edit('abc', 3);
  await e.enter();
  await currentEditor().enter();
  await undo();
  expect(lines()).toEqual(['abc', '']);
  await undo();
  expect(lines()).toEqual(['abc']);
  await redo();
  await currentEditor().type('!');
  expect(lines()).toEqual(['abc', '!']);
});

it('undo restores the original selection after pasting into the same editor', async () => {
  const e = await edit('before OLD after', 7, 10);
  await e.paste('first\nsecond');
  await undo();
  await currentEditor().type('new');
  expect(lines()).toEqual(['before new after']);
});

it('undo after leaving the edited line does not steal focus', async () => {
  const other = app.ws.createBlock({ pageId }, { text: 'Elsewhere' });
  const e = await edit('abcd', 2);
  await e.enter();
  await act(async () => app.edit(key, other.id, 1));
  await undo();
  expect(app.ui.get().editing?.blockId).toBe(other.id);
});

it('inserts a divider after a populated line without replacing its branch', async () => {
  await edit('Keep me', 7);
  const line = app.store.flatten(pageId)[0].block;
  await act(async () => { app.ws.createBlock({ pageId, parentId: line.id }, { text: 'Child' }); });
  await act(async () => { insertDivider(key, line, 7); });
  expect(lines()).toEqual(['Keep me', 'Child', '', '']);
  expect(app.store.flatten(pageId)[2].block.type).toBe('divider');
  await undo();
  expect(lines()).toEqual(['Keep me', 'Child']);
  await currentEditor().type('!');
  expect(lines()).toEqual(['Keep me!', 'Child']);
});

it('undoing a typed divider brings the editor back to the previous line', async () => {
  const e = await edit('--', 2);
  await e.type('-');
  expect(app.store.flatten(pageId).map(r => r.block.type)).toEqual(['divider', 'text']);
  await undo();
  await currentEditor().type('x');
  expect(lines()).toEqual(['--x']);
});

it('keeps a single-line paste separate from typing on both sides', async () => {
  const e = await edit('original', -1);
  await e.type('1');
  await e.paste('22');
  await e.type('3');
  await undo();
  expect(lines()).toEqual(['original122']);
  await undo();
  expect(lines()).toEqual(['original1']);
  await redo();
  await currentEditor().type('!');
  expect(lines()).toEqual(['original122!']);
});

it('undoing a paste over a selection reselects the original words', async () => {
  const e = await edit('old text', 0, 3);
  await e.paste('replacement');
  await undo();
  await currentEditor().type('new');
  expect(lines()).toEqual(['new text']);
});

it('undoing formatting restores both the words and the selection', async () => {
  const e = await edit('old text', 0, 3);
  await e.format('bold');
  expect(lines()).toEqual(['**old** text']);
  await undo();
  expect(app.ui.get().editing).toMatchObject({ caret: 0, focus: 3, restore: true });
  await currentEditor().type('new');
  expect(lines()).toEqual(['new text']);
});

it.each([
  'use \\#plain and \\@nobody',
  'literal \\[[Page]] and \\((ref123))',
  'a \\*literal\\* and \\_under\\_',
  'keep \\\\ and \\{{foo}}',
  '**use \\#plain**',
  'read [docs](docs) and [https://x.test](https://x.test)',
  'see #[[work]]shop and [[ Page | Link ]]',
  'keep {{ Custom   ABC }} here',
  'watch `  spaced  ` here',
  'watch ` ` here',
  'see **bold [[Page]] here** and **` x `**',
  'see *a #[[Tag]] and [link](url) together*',
  '[[|unfinished]]',
])('keeps the source of %s intact while editing elsewhere', async text => {
  const e = await edit(text, -1);
  await e.type('!');
  expect(lines()).toEqual([text + '!']);
});

it('places the split after the escaped character, counting only its visible width', async () => {
  const e = await edit('a \\#tag', 3);
  await e.enter();
  expect(lines()).toEqual(['a \\#', 'tag']);
});

it('types plain text after bold, but goes on in bold once some of it is deleted', async () => {
  const e = await edit('Some **bold words**', 15);
  await e.type('!');
  expect(lines()).toEqual(['Some **bold words**!']);
  await act(async () => app.stopEditing());
  const id = app.store.flatten(pageId)[0].block.id;
  await act(async () => app.edit(key, id, 15));
  const again = currentEditor();
  await again.erase(3);
  await again.type('ld');
  expect(lines()).toEqual(['Some **bold wold**!']);
});

it('keeps both bold and italic on re-opening a formatted selection', async () => {
  const e = await edit('word', 0, 4);
  await e.format('bold');
  await e.format('italic');
  const id = app.store.flatten(pageId)[0].block.id;
  await act(async () => app.stopEditing());
  await act(async () => app.edit(key, id, 2));
  expect(currentEditor().el.textContent).toBe('word');
  await currentEditor().type('X');
  expect(lines()).toEqual(['***woXrd***']);
});

it('restores the initial selection and final caret for grouped typing', async () => {
  const e = await edit('old text', 0, 3);
  await e.type('n');
  await e.type('ew!');
  await undo();
  expect(lines()).toEqual(['old text']);
  expect(app.ui.get().editing).toMatchObject({ caret: 0, focus: 3 });
  await redo();
  await currentEditor().type('?');
  expect(lines()).toEqual(['new!? text']);
});

it('ends a typing group when the caret moves elsewhere in the line', async () => {
  const e = await edit('abcd', 2);
  await e.type('X');
  await e.move(0);
  await e.type('1');
  await e.type('2');
  await undo();
  expect(lines()).toEqual(['abXcd']);
  await undo();
  expect(lines()).toEqual(['abcd']);
  await currentEditor().type('!');
  expect(lines()).toEqual(['ab!cd']);
});

it('keeps the heading shortcut separate from typing the title', async () => {
  const e = await edit('##', 2);
  await e.type(' ');
  await e.type('Title');
  await undo();
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ text: '', type: 'heading' });
  await undo();
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ text: '##', type: 'text' });
});

it('waits for Enter or Space on ``` so language-tagged code blocks can be typed', async () => {
  const e = await edit('', 0);
  await e.type('`');
  await e.type('`');
  await e.type('`');
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ type: 'text', text: '```' });
  await e.type('chart');
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ type: 'text', text: '```chart' });
  await e.enter();
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ type: 'code', lang: 'chart', text: '' });
});

it('keeps ```word + Space as text, so a language is only taken on Enter', async () => {
  const e = await edit('```npm', 6);
  await e.type(' ');
  await e.type('install');
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ type: 'text', text: '```npm install' });
});

it('converts ```lang + Enter into a language-tagged code block, undone in one step', async () => {
  const e = await edit('```js', 5);
  await e.enter();
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ type: 'code', lang: 'js', text: '' });
  await act(async () => { app.undo(); });
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ type: 'text', text: '```js' });
});

it('converts ``` + Space into a plain code block', async () => {
  const e = await edit('```', 3);
  await e.type(' ');
  expect(app.store.flatten(pageId)[0].block).toMatchObject({ type: 'code', lang: null, text: '' });
});

it('keeps paste, formatted line merges and caret history inside a personal agent page', async () => {
  const sharedVersion = app.store.version;
  let saved = '';
  const { key, ws, pageId } = privateOutline('- ', body => { saved = body; });
  const rows = () => ws.store.flatten(pageId).map(r => r.block);
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key, workspace: ws })));
  await act(async () => app.edit(key, rows()[0].id, 0));
  await currentEditor().paste('- **abcd**\n- notes');
  expect(saved).toBe('- **abcd**\n- notes');
  await act(async () => app.edit(key, rows()[0].id, 2));
  await currentEditor().enter();
  expect(saved).toBe('- **ab**\n- **cd**\n- notes');
  await undo();
  expect(app.ui.get().editing).toMatchObject({ key, blockId: rows()[0].id, caret: 2 });
  await redo();
  await act(async () => mergeBackward(key, rows()[1]));
  expect(saved).toBe('- **abcd**\n- notes');
  await act(async () => mergeForward(key, rows()[0]));
  expect(saved).toBe('- **abcd**notes');
  expect(app.store.version).toBe(sharedVersion);
  expect(lines()).toEqual([]);
});

const MOD_DOWN = isMac ? { metaKey: true } : { ctrlKey: true };
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => act(async () => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
});

it('reads **bold** typed a character at a time as bold, not italic with asterisks', async () => {
  const e = await edit('', 0);
  for (const c of 'a **bold') await e.type(c);
  await e.type('*');
  await e.type('*');
  expect(lines()).toEqual(['a **bold**']);
  expect(e.el.textContent).toBe('a bold');
  await e.type(' on');
  expect(lines()).toEqual(['a **bold** on']);
});

it.each([['~~gone~~', 'gone'], ['==lit==', 'lit'], ['*it*', 'it'], ['***both***', 'both']])('shows %s without its marks once it is typed', async (md, shown) => {
  const e = await edit('', 0);
  for (const c of md) await e.type(c);
  expect(lines()).toEqual([md]);
  expect(e.el.textContent).toBe(shown);
});

it('moves the line being edited with the arrow keys and the main modifier', async () => {
  app.ws.createBlock({ pageId }, { text: 'one' });
  const e = await edit('two', 1);
  await press(e.el, 'ArrowUp', { ...MOD_DOWN, shiftKey: true });
  expect(lines()).toEqual(['two', 'one']);
  await press(currentEditor().el, 'ArrowDown', { ...MOD_DOWN, shiftKey: true });
  expect(lines()).toEqual(['one', 'two']);
});

it('folds and unfolds the line being edited, and leaves the keys alone on one without children', async () => {
  const e = await edit('parent', 0);
  const parent = app.store.flatten(pageId)[0].block;
  const up = () => new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true, ...MOD_DOWN });
  const alone = up();
  await act(async () => void e.el.dispatchEvent(alone));
  expect(alone.defaultPrevented).toBe(false);
  await act(async () => void app.ws.createBlock({ pageId, parentId: parent.id }, { text: 'child' }));
  await act(async () => void e.el.dispatchEvent(up()));
  expect(app.store.block(parent.id)!.collapsed).toBe(true);
  await press(currentEditor().el, 'ArrowDown', MOD_DOWN);
  expect(app.store.block(parent.id)!.collapsed).toBeFalsy();
});

it('indents the code with Tab in a code block, not the block', async () => {
  const above = app.ws.createBlock({ pageId }, { text: 'above' });
  const b = app.ws.createBlock({ pageId }, { type: 'code', text: 'if (x) {\ngo();' });
  app.edit(key, b.id, 9);
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
  await press(currentEditor().el, 'Tab');
  expect(app.store.block(b.id)).toMatchObject({ text: 'if (x) {\n  go();', parentId: null });
  await press(currentEditor().el, 'Tab', { shiftKey: true });
  expect(app.store.block(b.id)).toMatchObject({ text: 'if (x) {\ngo();', parentId: null });
  // the block itself still nests with the other indent key
  await press(currentEditor().el, ';', MOD_DOWN);
  expect(app.store.block(b.id)!.parentId).toBe(above.id);
});

it('indents every selected line of code and keeps the selection on it', () => {
  const code = 'a\n\nb\nc';
  expect(indentCode(code, 0, 4, 1)).toEqual({ text: '  a\n\n  b\nc', anchor: 0, focus: 8 });
  expect(indentCode(code, 4, 0, 1)).toEqual({ text: '  a\n\n  b\nc', anchor: 8, focus: 0 });
  // a selection that ends at the start of a line doesn't take it
  expect(indentCode('a\nb', 0, 2, 1)).toEqual({ text: '  a\nb', anchor: 0, focus: 4 });
  expect(indentCode('    a\n\tb\nc', 3, 9, -1)).toEqual({ text: '  a\nb\nc', anchor: 1, focus: 6 });
  expect(indentCode('  a', 1, 1, -1)).toEqual({ text: 'a', anchor: 0, focus: 0 });
});

it.each([4, 2])('Enter at %i in a list of results finishes the line instead of adding one it cannot show', async (at) => {
  const b = app.ws.createBlock({ pageId }, { type: 'task', status: 'todo', text: 'done' });
  app.ws.createBlock({ pageId, parentId: b.id }, { text: 'note' });
  app.edit(key, b.id, at);
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key, only: [b.id] })));
  const e = currentEditor();
  await e.type('!');
  await e.enter();
  expect(lines()).toEqual(['done'.slice(0, at) + '!' + 'done'.slice(at), 'note']);
  expect(app.ui.get().editing).toBeNull();
});

it('keeps the caret in a list of results after pasting several lines', async () => {
  const b = app.ws.createBlock({ pageId }, { text: 'found' });
  app.edit(key, b.id, 5);
  await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key, only: [b.id] })));
  await currentEditor().paste('- one\n- two');
  expect(lines()).toEqual(['found', 'one', 'two']);
  expect(app.ui.get().editing).toMatchObject({ blockId: b.id });
  expect(host.querySelector('.lex')).toBeTruthy();
});

// A menu that offers nothing isn't on screen, and one typed past before it could open never was. Either way
// the editor went on leaving Enter to it, so Enter made a line break inside the line.
it('starts a new line on Enter when the @ menu has nothing to offer', async () => {
  const e = await edit('', 0);
  for (const c of 'Ask @zoe about lunch') await e.type(c);
  expect(document.querySelector('.typeahead.popover')).toBeNull();
  await e.enter();
  expect(lines()).toEqual(['Ask @zoe about lunch', '']);
});

it('starts a new line on Enter after typing past an @ faster than its menu opens', async () => {
  const e = await edit('', 0);
  const editor = getNearestEditorFromDOMNode(e.el)!;
  await act(async () => {
    for (const c of 'Meet @ noon') editor.update(() => { $getSelection()!.insertText(c); }, { discrete: true });
  });
  await e.enter();
  expect(lines()).toEqual(['Meet @ noon', '']);
});

it('still leaves Enter to a menu that is showing', async () => {
  const e = await edit('', 0);
  for (const c of 'Order #glass') await e.type(c);
  expect(document.querySelector('.typeahead.popover')).toBeTruthy();
  await e.enter();
  expect(lines()).toEqual(['Order #glass ']);
});

describe('a status key on selected lines', () => {
  let ids: string[];
  const statuses = () => ids.map((id) => app.store.block(id)!).map((b) => (b.type === 'task' ? b.status : b.type));
  const status = (key: string) => act(async () => { handleSelectionKey(new KeyboardEvent('keydown', { key, ...MOD_DOWN })); });
  beforeEach(async () => {
    const heading = app.ws.createBlock({ pageId }, { type: 'heading', level: 2, text: 'Build' });
    const a = app.ws.createBlock({ pageId, parentId: heading.id }, { type: 'task', status: 'done', text: 'Dig' });
    const b = app.ws.createBlock({ pageId, parentId: heading.id }, { type: 'task', status: 'todo', text: 'Pour' });
    const c = app.ws.createBlock({ pageId, parentId: b.id }, { type: 'task', status: 'todo', text: 'Mix' });
    const n = app.ws.createBlock({ pageId }, { text: 'A note' });
    ids = [heading, a, b, c, n].map((x) => x.id);
    await act(async () => root.render(createElement(Outliner, { pageId, instanceKey: key })));
    await act(async () => app.select(key, ids));
  });

  it('finishes every task, nested ones too, and turns nothing else into one', async () => {
    await status('l');
    expect(statuses()).toEqual(['heading', 'done', 'done', 'done', 'text']);
    await act(async () => { app.ws.undo(); });
    expect(statuses()).toEqual(['heading', 'done', 'todo', 'todo', 'text']);
    await status('l');
    await status('l');
    expect(statuses()).toEqual(['heading', 'todo', 'todo', 'todo', 'text']);
  });

  it('cycles them together', async () => {
    await status('Enter');
    expect(statuses()).toEqual(['heading', 'done', 'done', 'done', 'text']);
  });

  it('still makes tasks of plain lines on their own', async () => {
    await act(async () => app.select(key, [ids[4]]));
    await status('Enter');
    expect(statuses()[4]).toBe('todo');
  });
});
