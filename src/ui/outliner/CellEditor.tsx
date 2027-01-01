// The editor of one table cell, in the cell's own place. Its words behave as a line's do (links, tags, dates,
// formats, menus); what makes or splits lines (`# `, Enter, `/`) isn't here. Saved as it's typed, so leaving a
// cell never asks and Esc takes nothing back: undo does.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { mergeRegister } from '@lexical/utils';
import {
  $addUpdateTag, $getSelection, $isRangeSelection, COMMAND_PRIORITY_CRITICAL, COMMAND_PRIORITY_HIGH, CUT_TAG, FORMAT_TEXT_COMMAND, HISTORY_PUSH_TAG, INSERT_PARAGRAPH_COMMAND,
  KEY_ARROW_DOWN_COMMAND, KEY_ARROW_LEFT_COMMAND, KEY_ARROW_RIGHT_COMMAND, KEY_ARROW_UP_COMMAND, KEY_DOWN_COMMAND, KEY_ENTER_COMMAND, KEY_ESCAPE_COMMAND, KEY_TAB_COMMAND,
  PASTE_COMMAND, PASTE_TAG, REDO_COMMAND, SKIP_SCROLL_INTO_VIEW_TAG, UNDO_COMMAND, type UpdateListener,
} from 'lexical';
import { app, type Editing } from '../../client/app';
import type { Block } from '../../../shared/types';
import { cellText, textTable } from '../../../shared/rich';
import { pastedCells } from '../../../shared/grid';
import { isMac } from '../util';
import { $pasteWords, $stepOverChip, $typeText, caretX, formatKey, onEdgeLine, registerWords, rereads, swallowSpace, THEME, Typeahead } from './BlockEditor';
import { TOKEN_NODES } from './lexical/nodes';
import { $getCaretOffset, $importMarkdown, $markdownSelection, $setCaretOffset, $textLength, visibleText } from './lexical/bridge';
import { activeEditor, type ActiveEditor } from './active';
import type { TableControl } from './tableControl';

interface Props {
  control: TableControl;
  block: Block;
  instanceKey: string;
  editing: Editing;
  /** what the cell holds now */
  text: string;
  /** Enter goes on to edit the cell below, so the on-screen keyboard stays */
  touch: boolean;
}

export function CellEditor(props: Props) {
  const initialConfig = useMemo(
    () => ({
      namespace: 'sage-cell',
      theme: THEME,
      nodes: TOKEN_NODES,
      onError: (e: Error) => console.error(e),
      editorState: () => $importMarkdown(props.editing.cell?.fresh === undefined ? props.text : ''),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return (
    <LexicalComposer initialConfig={initialConfig}>
      <RichTextPlugin contentEditable={<ContentEditable className="cell lex" spellCheck aria-label="Cell" aria-multiline="true" />} placeholder={null} ErrorBoundary={LexicalErrorBoundary} />
      <Behavior {...props} />
    </LexicalComposer>
  );
}

/** each time a cell is opened is its own run of typing to undo */
let sessions = 0;

function Behavior({ control, block, instanceKey, editing, text, touch }: Props) {
  const [editor] = useLexicalComposerContext();
  const lastLocal = useRef(text);
  const menuOpen = useRef(false);
  const spot = useRef(editing.cell!);
  spot.current = editing.cell!;
  const blockRef = useRef(block);
  blockRef.current = block;
  /** typed over what the cell held, until the first of it is saved */
  const fresh = useRef(editing.cell?.fresh);
  const first = useRef(fresh.current !== undefined);

  useLayoutEffect(() => {
    const session = ++sessions;
    const position = (): Editing => {
      const sel = $getSelection();
      const { row, col } = spot.current;
      return { key: instanceKey, blockId: control.id, cell: { row, col, typing: true }, caret: $getCaretOffset(), focus: $isRangeSelection(sel) && !sel.isCollapsed() ? $getCaretOffset('focus') : undefined };
    };
    let typingAt: number | undefined;
    let group = 0;
    let wasComposing = false;
    const onUpdate: UpdateListener = ({ tags, dirtyElements, dirtyLeaves, prevEditorState, editorState }) => {
      if (tags.has('import') || (!dirtyElements.size && !dirtyLeaves.size)) return;
      const { md, before } = editorState.read(() => $markdownSelection());
      const refresh = !tags.has(PASTE_TAG) && !menuOpen.current && rereads(editorState, md, before);
      // a composed word begins as a stand-in with no width, and is one run of typing until it's settled
      const value = cellText(md.replace(/\u200b/g, ''));
      const composing = editor.isComposing();
      const composed = composing || wasComposing;
      wasComposing = composing;
      if (composing && !value) return;
      if (value !== lastLocal.current) {
        // clipboard and formatting actions are steps of their own, as in a line
        const separate = tags.has(PASTE_TAG) || tags.has(CUT_TAG) || tags.has(HISTORY_PUSH_TAG);
        const { row, col } = spot.current;
        const start: Editing = first.current ? { key: instanceKey, blockId: control.id, cell: { row, col } } : prevEditorState.read(position);
        const end = editorState.read(position);
        if (refresh) (end.caret = visibleText(before).length), (end.focus = undefined);
        if (typingAt !== undefined && !composed && (start.caret !== typingAt || start.focus !== undefined)) group++;
        typingAt = separate ? undefined : end.caret;
        first.current = false;
        lastLocal.current = value;
        control.write(value, { before: start, end, group: separate ? undefined : `cell:${control.id}:${session}:${group}` });
      } else if (typingAt !== undefined) typingAt = editorState.read(() => $getCaretOffset()); // a space at the end, kept only once a word follows
      if (refresh)
        editor.update(() => {
          $importMarkdown(md);
          $setCaretOffset(visibleText(before).length);
        }, { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] });
    };

    const down = () => {
      const { row, col } = spot.current;
      if (touch && row + 1 < control.size().rows) control.type(row + 1, col);
      else control.select(row + 1, col);
    };
    const vertical = (e: KeyboardEvent, dir: -1 | 1) => {
      if (menuOpen.current || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return false;
      if (!window.getSelection()?.isCollapsed || !onEdgeLine(editor, dir)) return false;
      e.preventDefault();
      const x = caretX(editor.getRootElement()) ?? undefined;
      queueMicrotask(() => control.move(dir, 0, { x }));
      return true;
    };
    const sideways = (e: KeyboardEvent, dir: -1 | 1) => {
      if (e.shiftKey || menuOpen.current || !$stepOverChip(dir)) return false;
      e.preventDefault();
      return true;
    };
    return mergeRegister(
      editor.registerUpdateListener(onUpdate),
      registerWords(editor, { live: app.editorWorkspace(instanceKey) === app.ws }),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (e: KeyboardEvent | null) => {
          if (menuOpen.current || e?.isComposing) return false;
          const mod = e && (isMac ? e.metaKey : e.ctrlKey);
          if (e?.shiftKey && !mod) return false; // a line break in the cell (RichText inserts it)
          e?.preventDefault();
          queueMicrotask(() => (mod ? control.lineBelow() : down()));
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      // an on-screen keyboard's Enter that comes as input, with no key
      editor.registerCommand(INSERT_PARAGRAPH_COMMAND, () => (queueMicrotask(down), true), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(
        KEY_TAB_COMMAND,
        (e: KeyboardEvent) => {
          if (menuOpen.current) return false;
          e.preventDefault();
          queueMicrotask(() => control.next(e.shiftKey ? -1 : 1));
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        (e: KeyboardEvent) => {
          if (menuOpen.current) return false;
          e.preventDefault();
          e.stopPropagation();
          const { row, col } = spot.current;
          queueMicrotask(() => control.select(row, col));
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(KEY_ARROW_UP_COMMAND, (e: KeyboardEvent) => vertical(e, -1), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(KEY_ARROW_DOWN_COMMAND, (e: KeyboardEvent) => vertical(e, 1), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(KEY_ARROW_LEFT_COMMAND, (e: KeyboardEvent) => sideways(e, -1), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(KEY_ARROW_RIGHT_COMMAND, (e: KeyboardEvent) => sideways(e, 1), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(UNDO_COMMAND, () => (app.undo(), true), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(REDO_COMMAND, () => (app.redo(), true), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_DOWN_COMMAND, (e: KeyboardEvent) => swallowSpace(editor, e) || formatKey(editor, e), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(
        PASTE_COMMAND,
        (e) => {
          const data = (e as ClipboardEvent).clipboardData;
          const sel = $getSelection();
          if (!data || !$isRangeSelection(sel)) return false;
          e.preventDefault();
          const words = data.getData('text/plain');
          // several cells go in the table from here on; anything else is words in this one
          const cells = words.includes('\t') || textTable(words) ? pastedCells(words) : [];
          if (data.files.length || cells.length > 1 || (cells[0]?.length ?? 0) > 1) {
            queueMicrotask(() => control.paste(data));
            return true;
          }
          if (!words) return true;
          $addUpdateTag(PASTE_TAG);
          $pasteWords(sel, words.replace(/\r\n?/g, '\n').replace(/\n+$/, ''));
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
  }, [editor, control, instanceKey, touch]);

  // the caret, as the cell opens and when undo puts it back
  useLayoutEffect(() => {
    const root = editor.getRootElement();
    if (root && document.activeElement === root) {
      if (!editing.restore) return;
      lastLocal.current = text;
      editor.update(() => {
        $importMarkdown(text);
        $setCaretOffset(editing.caret ?? -1, editing.focus);
      }, { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] });
      return;
    }
    editor.focus(() => {
      const typed = fresh.current;
      fresh.current = undefined;
      if (typed) editor.update(() => {
        const sel = $getSelection();
        if ($isRangeSelection(sel)) sel.insertText(typed);
      });
      else if (typed === undefined) editor.update(() => $setCaretOffset(editing.caret ?? -1, editing.focus), { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] });
    }, { defaultSelection: 'rootEnd' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, editing.seq]);

  // changed by someone else, or undone
  useEffect(() => {
    if (text === lastLocal.current) return;
    lastLocal.current = text;
    editor.update(() => {
      const at = $getCaretOffset();
      $importMarkdown(text);
      $setCaretOffset(Math.min(at, $textLength()));
    }, { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] });
  }, [text, editor]);

  useEffect(() => {
    const handle: ActiveEditor = {
      key: instanceKey,
      block: () => blockRef.current,
      caret: () => editor.getEditorState().read(() => $getCaretOffset()),
      type: (t) => editor.update(() => $typeText(t)),
      format: (style) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, style),
      table: control,
    };
    activeEditor.set(handle);
    return () => {
      if (activeEditor.get() === handle) activeEditor.set(null);
    };
  }, [editor, instanceKey, control]);

  return <Typeahead instanceKey={instanceKey} menuOpen={menuOpen} />;
}
