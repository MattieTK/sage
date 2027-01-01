// The block editor: one Lexical editor mounted on the block being edited. WYSIWYG inline tokens
// (page links, tags, dates, mentions, block refs, links) with markdown as the storage format.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { LexicalTypeaheadMenuPlugin } from '@lexical/react/LexicalTypeaheadMenuPlugin';
import { MenuOption } from '@lexical/react/LexicalMenuOption';
import { mergeRegister } from '@lexical/utils';
import {
  $addUpdateTag,
  $formatText,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $createTextNode,
  $insertNodes,
  $isTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $isLineBreakNode,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_CRITICAL,
  KEY_ENTER_COMMAND,
  KEY_TAB_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_DOWN_COMMAND,
  UNDO_COMMAND,
  REDO_COMMAND,
  PASTE_COMMAND,
  PASTE_TAG,
  CUT_TAG,
  HISTORY_PUSH_TAG,
  type UpdateListener,
  FORMAT_TEXT_COMMAND,
  BLUR_COMMAND,
  CLICK_COMMAND,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type LexicalNode,
  $isElementNode,
  TextNode,
  type RangeSelection,
  type LexicalEditor,
  type EditorState,
} from 'lexical';
import { instructionNodes, isPrivateOutline } from '../../client/private-outline';
import { attach } from '../../client/uploads';
import type { Block, Page } from '../../../shared/types';
import type { NameMatch } from '../../../shared/jump';
import { mentionableAssignees } from '../../../shared/comments';
import { isListed } from '../../../shared/archive';
import { flagByMarker } from '../../../shared/types';
import { parseInline, type Inline } from '../../../shared/inline';
import { parseDate, formatDate, todayIso, iso, addDays, today } from '../../../shared/dates';
import { parseMarkdown, type MdNode } from '../../../shared/markdown';
import { textTable } from '../../../shared/rich';
import { app, type Editing } from '../../client/app';
import { cx, fuzzyScore, isMac } from '../util';
import { canStartColumns, startColumns } from './columns';
import { copiedCells, focusPasted, hasFileOrHtml, insertDivider, joinText, startSection, outliners, splitBlock, mergeBackward, mergeForward, focusSibling, indent, outdent, moveBlock, toggleCollapse, cycleTask, scheduleToday, focusBlock, selectRange, rowsOf, startPress } from './commands';
import { pluginHost } from '../../plugins/host';
import { pageTitle, pageIcon } from '../actions';
import { blockRefLabel, contentClass } from './tokens';
import { Hit, rankLines, rankPages } from '../nameMatch';
import { zoomTo } from './zoom';
import { activeEditor, type ActiveEditor } from './active';
import { indentCode } from './codeIndent';
import { insertTable } from './tableControl';
import { visibleBottom, byTouch } from '../../client/media';
import { openChip, openChipMenu, openLinkMenu, openTagMenu } from './chips';
import { closeGap } from '../../../shared/tags';
import { linkMarkdown } from '../../../shared/inline';
import { TOKEN_NODES, $isTokenNode, TagNode, ExtLinkNode, $createExtLinkNode, $createPageLinkNode, $createTagNode, $createDateNode, $createMentionNode, $createBlockRefNode } from './lexical/nodes';
import { $importMarkdown, $markdownSelection, $getCaretOffset, $setCaretOffset, $textLength, $editorStructureCount, $staleChips, structureCount, visibleText, dateLabel } from './lexical/bridge';
import { detectTrigger, rankTitles, rankTags, type Kind } from './typeahead';
import { TypeaheadMenu } from './TypeaheadMenu';
import { openDatePicker } from '../DatePicker';
import { STARTER_ARTIFACT_HTML } from '../rich/ArtifactView';

export const THEME = {
  paragraph: 'blk-p',
  text: { bold: 'fmt-bold', italic: 'fmt-italic', strikethrough: 'fmt-strike', code: 'fmt-code', highlight: 'fmt-mark', underline: 'fmt-underline' },
};

export function BlockEditor({ block: b, instanceKey, editing }: { block: Block; instanceKey: string; editing: Editing }) {
  const raw = b.type === 'code';
  const initialConfig = useMemo(
    () => ({
      namespace: 'sage-block',
      theme: THEME,
      nodes: TOKEN_NODES,
      onError: (e: Error) => console.error(e),
      editorState: () => $importMarkdown(b.text ?? '', raw),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [b.id, raw],
  );
  return (
    <LexicalComposer key={b.id + (raw ? ':raw' : '')} initialConfig={initialConfig}>
      <div className="editor-wrap">
        <RichTextPlugin
          contentEditable={
            <ContentEditable
              className={cx(contentClass(b), 'lex')}
              spellCheck={!raw}
              data-block={b.id}
              onMouseDown={(e) => e.button === 0 && !e.shiftKey && startPress(instanceKey, b.id, e)}
            />
          }
          placeholder={null}
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
      <Behavior block={b} instanceKey={instanceKey} editing={editing} raw={raw} />
    </LexicalComposer>
  );
}

// ---------------- behaviour ----------------

function Behavior({ block: b, instanceKey, editing, raw }: { block: Block; instanceKey: string; editing: Editing; raw: boolean }) {
  const ws = app.editorWorkspace(instanceKey);
  const [editor] = useLexicalComposerContext();
  const lastLocal = useRef(b.text ?? '');
  const blockRef = useRef(b);
  blockRef.current = b;
  const menuOpen = useRef(false);

  // focus + caret on (re)entry. Lexical's own scroll-into-view is skipped: a click never scrolls, and
  // keyboard navigation scrolls only as far as needed to reveal the line.
  useLayoutEffect(() => {
    const root = editor.getRootElement();
    // A focused editor owns its selection: a focus request for the line that already has focus (e.g. after
    // indent/outdent re-renders the outline) must not move the caret — the user may have typed since.
    if (root && document.activeElement === root) {
      if (editing.restore) {
        lastLocal.current = b.text;
        editor.update(() => {
          $importMarkdown(b.text, raw);
          $setCaretOffset(editing.caret ?? -1, editing.focus);
        }, { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] });
      }
      return;
    }
    editor.focus(
      () => {
        const goal = editing.goal;
        editor.update(() => $setCaretOffset(editing.caret ?? -1, editing.focus), {
          tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG],
          // arriving from the line above or below: the caret goes where it was on screen, once the text is laid out
          onUpdate: goal ? () => caretToX(editor, goal.x, goal.up) : undefined,
        });
        revealIfHidden(editor.getRootElement());
      },
      { defaultSelection: 'rootEnd' },
    );
  }, [editor, editing.seq]);

  // remote / undo changes flow in
  useEffect(() => {
    const text = b.text ?? '';
    if (text === lastLocal.current) return;
    lastLocal.current = text;
    editor.update(
      () => {
        const c = $getCaretOffset();
        $importMarkdown(text, raw);
        $setCaretOffset(Math.min(c, $textLength()));
      },
      { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] },
    );
  }, [b.text, editor, raw]);

  useEffect(() => {
    /** The browser caret, in visible characters from the start of the line, read from the DOM. Key handlers
        use this rather than Lexical's selection, which lags behind fast key repeat. Line breaks (<br>) count 1. */
    const domCaret = () => {
      const root = editor.getRootElement();
      const ds = window.getSelection();
      if (!root || !ds || !ds.rangeCount || !root.contains(ds.anchorNode)) return null;
      const offset = (node: Node, at: number) => {
        const r = document.createRange();
        r.setStart(root, 0);
        r.setEnd(node, at);
        const frag = r.cloneContents();
        const brs = frag.querySelectorAll('br').length;
        const paras = Math.max(0, frag.querySelectorAll('p').length - 1);
        return r.toString().length + brs + paras;
      };
      const at = offset(ds.anchorNode!, ds.anchorOffset);
      const focus = !ds.isCollapsed && root.contains(ds.focusNode) ? offset(ds.focusNode!, ds.focusOffset) : at;
      return { at, focus, collapsed: ds.isCollapsed };
    };
    // Adopt the browser selection only for keys we handle, never before the browser's own action.
    const $adoptDomSelection = () => {
      const c = domCaret();
      if (c) $setCaretOffset(c.at, c.focus);
    };
    const $atStart = () => {
      const c = domCaret();
      return !!c && c.collapsed && c.at === 0;
    };
    const $atEnd = () => {
      const c = domCaret();
      return !!c && c.collapsed && c.at >= $textLength();
    };

    /** markdown shortcuts typed at the start of a line ("# ", "[] ", "> ", "1. ", "```", "---") */
    const shortcut = (md: string, start: Editing): boolean => {
      const blk = blockRef.current;
      let m: RegExpExecArray | null;
      const set = (patch: Partial<Block>, rest: string) => {
        lastLocal.current = rest;
        app.recordEdit(start, () => ws.updateBlock(blk.id, { ...patch, text: rest }),
          { key: instanceKey, blockId: blk.id, caret: 0 });
        // Apply the replacement and caret together. A delayed reset can land
        // after the user has started typing the title.
        editor.update(() => {
          $importMarkdown(rest, patch.type === 'code');
          $setCaretOffset(0);
        }, { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] });
        return true;
      };
      if (blk.type === 'task') {
        const fm = /^\[(.)\] ([\s\S]*)$/.exec(md);
        if (fm && flagByMarker(fm[1])) return set({ status: flagByMarker(fm[1])!.status }, fm[2]);
        return false;
      }
      if (blk.type !== 'text' && blk.type !== 'numbered') return false;
      if ((m = /^(#{1,6}) ([\s\S]*)$/.exec(md))) return set({ type: 'heading', level: m[1].length }, m[2]);
      if ((m = /^(?:\[\s?\]|\*|- \[ \]|TODO) ([\s\S]*)$/.exec(md))) return set({ type: 'task', status: 'todo' }, m[1]);
      if ((m = /^(?:- )?\[(.)\] ([\s\S]*)$/.exec(md)) && flagByMarker(m[1])) return set({ type: 'task', status: flagByMarker(m[1])!.status }, m[2]);
      if ((m = /^> ([\s\S]*)$/.exec(md))) return set({ type: 'quote' }, m[1]);
      if ((m = /^1[.)] ([\s\S]*)$/.exec(md))) return set({ type: 'numbered' }, m[1]);
      if ((m = /^[-+] ([\s\S]*)$/.exec(md)) && blk.type === 'text') return set({}, m[1]);
      // a bare fence turns on Space; one with a language only on Enter, so "```npm install" stays text
      if (md === '``` ') return set({ type: 'code', lang: null }, '');
      if (md === '```table') return insertTable(instanceKey, blk.id, { before: start, replace: true }), true;
      if ((m = /^```([\w+#.-]*)$/.exec(md))) return set({ type: 'code', lang: m[1] || null }, '');
      if (md === '---') return insertDivider(instanceKey, blk, -1, true);
      return false;
    };

    let typingAt: number | undefined;
    let group = 0;
    const onUpdate: UpdateListener = ({ tags, dirtyElements, dirtyLeaves, prevEditorState, editorState }) => {
      if (tags.has('import')) return;
      if (!dirtyElements.size && !dirtyLeaves.size) return;
      const { md, before } = editorState.read(() => $markdownSelection(raw));
      if (md === lastLocal.current) return;
      // Keep clipboard and formatting actions out of the typing group on either side.
      // Pasted text was already parsed in $paste and isn't a typed line shortcut.
      const separate = tags.has(PASTE_TAG) || tags.has(CUT_TAG) || tags.has(HISTORY_PUSH_TAG);
      const blk = blockRef.current;
      const position = () => $editPosition(instanceKey, blk);
      const start = prevEditorState.read(position);
      const typed = before.slice(-1);
      if (!raw && !separate) {
        if (blockRef.current.type === 'divider') ws.updateBlock(blockRef.current.id, { type: 'text' });
        if ((typed === ' ' || md === '---') && !before.slice(0, -1).includes(' ') && shortcut(md, start)) return;
        if (/^(#{1,6}|\[.\]|>|1\.)$/.test(before.slice(0, -1)) && typed === ' ' && shortcut(md, start)) return;
      }
      // Re-read completed Markdown and any chip that no longer matches its source.
      const refresh = !raw && !tags.has(PASTE_TAG) && !menuOpen.current && rereads(editorState, md, before);
      const end = refresh ? { key: instanceKey, blockId: blk.id, caret: visibleText(before).length } : editorState.read(position);

      // A move to another part of the line starts a new typing group. The first
      // group shares typeOver's key so typing over selected rows undoes together.
      if (typingAt !== undefined && (start.caret !== typingAt || start.focus !== undefined)) group++;
      typingAt = separate ? undefined : end.caret;
      const label = 'edit:' + blk.id + (group ? ':' + group : '');
      lastLocal.current = md;
      if (md !== blk.text) {
        app.recordEdit(start, () => ws.updateBlock(blk.id, { text: md }), end, separate ? undefined : label);
      }
      if (refresh) {
        editor.update(
          () => {
            $importMarkdown(md, false);
            $setCaretOffset(end.caret ?? -1);
          },
          { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] },
        );
      }
    };

    const handleArrowVertical = (e: KeyboardEvent | null, dir: -1 | 1): boolean => {
      if (menuOpen.current) return false;
      const dc = domCaret();
      const atStart = () => !!dc && dc.collapsed && dc.at === 0;
      const atEnd = () => !!dc && dc.collapsed && dc.at >= $textLength();
      const collapsed = () => !!dc && dc.collapsed;
      const caret = () => dc?.at ?? 0;
      const blk = blockRef.current;
      const isMod = e && (isMac ? e.metaKey : e.ctrlKey);
      if (e && ((isMod && e.shiftKey) || (e.altKey && e.shiftKey))) {
        e.preventDefault();
        const at = caret();
        queueMicrotask(() => moveBlock(instanceKey, blk, dir, at));
        return true;
      }
      if (e?.altKey) {
        e.preventDefault();
        if (ws !== app.ws) return true;
        if (dir > 0) zoomTo(blk.pageId, blk.id, { caret: caret() });
        else {
          const route = app.activePanel.route;
          if (route.kind === 'page' && route.focus) zoomTo(blk.pageId, app.store.block(route.focus)?.parentId ?? null, { caret: caret() });
        }
        return true;
      }
      if (isMod) {
        e!.preventDefault();
        toggleCollapse(blk, dir < 0, ws);
        return true;
      }
      if (e?.shiftKey) {
        if ((dir < 0 && atStart()) || (dir > 0 && atEnd())) {
          e.preventDefault();
          const rows = rowsOf(instanceKey);
          const i = rows.findIndex((r) => r.block.id === blk.id);
          const t = rows[i + dir];
          if (t) selectRange(instanceKey, blk.id, t.block.id);
          else app.select(instanceKey, [blk.id]);
          return true;
        }
        return false;
      }
      if (!collapsed()) return false;
      // the first of a run of up/down presses fixes the x the caret keeps, within this line and across lines
      goalX ??= caretX(editor.getRootElement());
      if (!onEdgeLine(editor, dir)) return false;
      const c = caret();
      const vt = $getRootText();
      const lineStart = vt.lastIndexOf('\n', c - 1) + 1;
      if (focusSibling(instanceKey, blk, dir, c - lineStart, true, goalX ?? undefined)) {
        e?.preventDefault();
        return true;
      }
      return false;
    };

    return mergeRegister(
      editor.registerUpdateListener(onUpdate),
      registerWords(editor, { raw, live: ws === app.ws, blockId: () => blockRef.current.id }),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (e: KeyboardEvent | null) => {
          if (menuOpen.current) return false;
          const blk = blockRef.current;
          const isMod = e && (isMac ? e.metaKey : e.ctrlKey);
          if (e?.shiftKey && !isMod) return false; // soft line break (RichText inserts it)
          if (raw && !isMod) {
            e?.preventDefault();
            editor.update(() => {
              const s = $getSelection();
              if ($isRangeSelection(s)) s.insertLineBreak();
            });
            return true;
          }
          e?.preventDefault();
          if (isMod) {
            if (raw) {
              if (outliners.get(instanceKey)?.filtered) return app.stopEditing(), true;
              $adoptDomSelection();
              app.recordEdit($editPosition(instanceKey, blk), () => {
                focusBlock(instanceKey, ws.createBlock({ pageId: blk.pageId, parentId: blk.parentId, after: blk.id }).id, 0);
              });
            } else cycleTask(blk, ws);
            return true;
          }
          $adoptDomSelection();
          const parts = $markdownSelection(raw);
          if (!raw && !parts.selected && !parts.after && (blk.type === 'text' || blk.type === 'numbered') && /^```[\w+#.-]*$/.test(parts.before)) {
            const position = $editPosition(instanceKey, blk);
            const fence = parts.before;
            queueMicrotask(() => shortcut(fence, position));
            return true;
          }
          let { before, after } = parts;
          // inside a {{query …}} or {{embed …}}, Enter finishes it: the line breaks after its }}, never through it
          const close = after.indexOf('}}');
          if (!parts.selected && before.lastIndexOf('{{') > before.lastIndexOf('}}') && close >= 0) {
            before += after.slice(0, close + 2);
            after = after.slice(close + 2).replace(/^ /, '');
          }
          const position = $editPosition(instanceKey, blk);
          queueMicrotask(() => app.recordEdit(position, () => splitBlock(instanceKey, blk, before, after, parts.selected)));
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_TAB_COMMAND,
        (e: KeyboardEvent) => {
          if (menuOpen.current) return false;
          e.preventDefault();
          if (raw) {
            $adoptDomSelection();
            const text = $getRootText();
            const next = indentCode(text, $getCaretOffset('anchor'), $getCaretOffset('focus'), e.shiftKey ? -1 : 1);
            if (next.text === text) return true;
            $addUpdateTag(HISTORY_PUSH_TAG);
            $importMarkdown(next.text, true);
            $setCaretOffset(next.anchor, next.focus);
            return true;
          }
          const at = domCaret()?.at ?? 0;
          queueMicrotask(() => (e.shiftKey ? outdent(instanceKey, blockRef.current, at) : indent(instanceKey, blockRef.current, at)));
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        (e: KeyboardEvent) => {
          if (!$atStart()) return false;
          e.preventDefault();
          const blk = blockRef.current;
          queueMicrotask(() => app.recordEdit({ key: instanceKey, blockId: blk.id, caret: 0 }, () => mergeBackward(instanceKey, blk)));
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_DELETE_COMMAND,
        (e: KeyboardEvent) => {
          if (!$atEnd()) return false;
          e.preventDefault();
          const blk = blockRef.current;
          queueMicrotask(() => app.recordEdit({ key: instanceKey, blockId: blk.id, caret: -1 }, () => mergeForward(instanceKey, blk)));
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(KEY_ARROW_UP_COMMAND, (e: KeyboardEvent) => handleArrowVertical(e, -1), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(KEY_ARROW_DOWN_COMMAND, (e: KeyboardEvent) => handleArrowVertical(e, 1), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(
        KEY_ARROW_LEFT_COMMAND,
        (e: KeyboardEvent) => {
          if (e.shiftKey || menuOpen.current) return false;
          if ($stepOverChip(-1)) return e.preventDefault(), true;
          if (!$atStart()) return false;
          if (focusSibling(instanceKey, blockRef.current, -1, 'end', true)) {
            e.preventDefault();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ARROW_RIGHT_COMMAND,
        (e: KeyboardEvent) => {
          if (e.shiftKey || menuOpen.current) return false;
          if ($stepOverChip(1)) return e.preventDefault(), true;
          if (!$atEnd()) return false;
          if (focusSibling(instanceKey, blockRef.current, 1, 'start', true)) {
            e.preventDefault();
            return true;
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        () => {
          if (menuOpen.current) return false;
          app.select(instanceKey, [blockRef.current.id]);
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        UNDO_COMMAND,
        () => {
          app.undo();
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      editor.registerCommand(
        REDO_COMMAND,
        () => {
          app.redo();
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (e: KeyboardEvent) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Shift') goalX = null;
          if (swallowSpace(editor, e) || formatKey(editor, e)) return true;
          const isMod = isMac ? e.metaKey : e.ctrlKey;
          if (!isMod) return false;
          const k = e.key.toLowerCase();
          const blk = blockRef.current;
          const done = () => {
            e.preventDefault();
            e.stopPropagation();
            return true;
          };
          // Lexical has no arrow commands for ⌘ or Ctrl, so those reach the outline from here. Without children
          // to fold, ⌘↑ and ⌘↓ stay the text field's own.
          if ((k === 'arrowup' || k === 'arrowdown') && !e.altKey && (e.shiftKey || ws.store.hasChildren(blk.id)))
            return handleArrowVertical(e, k === 'arrowup' ? -1 : 1) && done();
          if (k === 'l' && !e.shiftKey) return ws.setTaskStatus(blk.id, blk.type === 'task' && blk.status === 'done' ? 'todo' : 'done'), done();
          if (k === 'l' && e.shiftKey) return cycleTask(blk, ws), done();
          if (k === 'j' && e.shiftKey) return ws === app.ws && scheduleToday(blk), done();
          if (k === '.' || k === '/') return toggleCollapse(blk, undefined, ws), done();
          if (k === ';') {
            const at = domCaret()?.at ?? 0;
            queueMicrotask(() => (e.shiftKey ? outdent(instanceKey, blk, at) : indent(instanceKey, blk, at)));
            return done();
          }
          if (k === 'a') {
            const all = editor.getEditorState().read(() => {
              const s = $getSelection();
              if (!$isRangeSelection(s)) return false;
              const t = s.getTextContent().length;
              return t > 0 && t >= $textLength();
            });
            if (all || $isEmpty(editor)) {
              const rows = rowsOf(instanceKey);
              const length = editor.getEditorState().read(() => $textLength());
              app.ui.update({ selection: { key: instanceKey, ids: rows.map((r) => r.block.id), anchor: blk.id, prior: { blockId: blk.id, length } }, editing: null });
              return done();
            }
          }
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        PASTE_COMMAND,
        (e: ClipboardEvent | KeyboardEvent | InputEvent) => {
          const ev = e as ClipboardEvent;
          if (!ev.clipboardData) return false;
          ev.preventDefault();
          $adoptDomSelection();
          $addUpdateTag(PASTE_TAG);
          const reused = $paste(ev.clipboardData, blockRef.current, instanceKey, raw);
          // A single pasted tree keeps this editor mounted and focused. Update it
          // before the next keystroke can overwrite the new parent in the store.
          if (reused) {
            lastLocal.current = reused.text;
            $addUpdateTag('import');
            $addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG);
            $importMarkdown(reused.text, reused.type === 'code');
            $setCaretOffset(reused.caret);
          }
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        BLUR_COMMAND,
        (e: FocusEvent) => {
          const to = e.relatedTarget as HTMLElement | null;
          if (to?.closest('.popover, .typeahead')) return false;
          setTimeout(() => {
            const cur = app.ui.get().editing;
            const root = editor.getRootElement();
            if (cur?.blockId === blockRef.current.id && cur.key === instanceKey && root && !root.contains(document.activeElement) && !document.activeElement?.closest('.popover, .typeahead')) app.stopEditing();
          }, 0);
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
  }, [editor, instanceKey, raw]);

  // expose this editor to controls outside it (the touch editing bar)
  useEffect(() => {
    const handle: ActiveEditor = {
      key: instanceKey,
      block: () => blockRef.current,
      format: (style) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, style),
      caret: () => editor.getEditorState().read(() => $getCaretOffset()),
      type: (text) => editor.update(() => $typeText(text)),
    };
    activeEditor.set(handle);
    // the on-screen keyboard opening (or the editing bar appearing) can cover the line being edited
    const vv = window.visualViewport;
    const onResize = () => {
      const root = editor.getRootElement();
      if (root && document.activeElement === root) revealIfHidden(root);
    };
    vv?.addEventListener('resize', onResize);
    return () => {
      vv?.removeEventListener('resize', onResize);
      if (activeEditor.get() === handle) activeEditor.set(null);
    };
  }, [editor, instanceKey]);

  return raw ? null : <Typeahead block={b} instanceKey={instanceKey} menuOpen={menuOpen} />;
}

/**
 * What the words being edited do, in a line or in a table's cell: formats apply, chips open and give their menus.
 * `live`: chips lead somewhere (not in someone's private instructions). `blockId`: the line whose date a chip's menu
 * can change.
 */
export function registerWords(editor: LexicalEditor, { raw = false, live, blockId }: { raw?: boolean; live: boolean; blockId?: () => string }): () => void {
  const onContextMenu = (e: MouseEvent) => {
    if (byTouch(e)) return;
    if (tagMenu(e) || chipMenu(e)) return;
    const link = editor.read(() => {
      const node = $getNearestNodeFromDOMNode(e.target as Node);
      return node instanceof ExtLinkNode ? { key: node.getKey(), label: node.getTextContent(), href: node.__href } : null;
    });
    const el = link && editor.getElementByKey(link.key);
    if (!link || !el) return;
    e.preventDefault();
    e.stopPropagation();
    openLinkMenu(e, {
      label: link.label,
      href: link.href,
      el,
      change: (next) =>
        editor.update(() => {
          const node = $getNodeByKey(link.key);
          if (!(node instanceof ExtLinkNode)) return;
          const rep = next ? $createExtLinkNode(next.href, next.label, linkMarkdown(next.label, next.href) === next.href) : $createTextNode(link.label);
          node.replace(rep);
          rep.selectNext(0, 0);
        }),
      // the menu and the link editor take focus from the line; give it back, caret after the link
      settle: () => editor.focus(),
    });
  };

  // the chip under the pointer, and its element
  const chipAt = (e: MouseEvent) => {
    const hit = editor.read(() => {
      const node = $getNearestNodeFromDOMNode(e.target as Node);
      return $isTokenNode(node) ? { key: node.getKey(), chip: node.chip() } : null;
    });
    const el = hit && editor.getElementByKey(hit.key);
    return hit && el ? { chip: hit.chip, el } : null;
  };

  // right-click on a page link, date, mention or reference: the menu a line being read gives it
  const chipMenu = (e: MouseEvent) => {
    const hit = chipAt(e);
    const chip = hit?.chip;
    if (!hit || !chip || (chip.t !== 'page' && chip.t !== 'date' && chip.t !== 'mention' && chip.t !== 'ref')) return false;
    e.preventDefault();
    e.stopPropagation();
    openChipMenu(e, { chip, el: hit.el, blockId: blockId?.(), editable: true, settle: () => editor.focus() });
    return true;
  };

  // a middle-click opens a chip in a side panel, as it does in a line being read
  const onAuxClick = (e: MouseEvent) => {
    if (e.button !== 1) return;
    const hit = chipAt(e);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    openChip(hit.chip, e, hit.el);
  };

  // right-click on a tag: the menu a line being read gives it, removing it from this editor's text
  const tagMenu = (e: MouseEvent) => {
    const tag = editor.read(() => {
      const node = $getNearestNodeFromDOMNode(e.target as Node);
      return node instanceof TagNode ? { key: node.getKey(), tag: node.__tag } : null;
    });
    const el = tag && editor.getElementByKey(tag.key);
    if (!tag || !el) return false;
    e.preventDefault();
    e.stopPropagation();
    openTagMenu(e, {
      tag: tag.tag,
      el,
      remove: () =>
        editor.update(() => {
          const node = $getNodeByKey(tag.key);
          if (!(node instanceof TagNode)) return;
          $removeWithGap(node);
        }),
      settle: () => editor.focus(),
    });
    return true;
  };

  return mergeRegister(
    // A caret put at the end of **bold** types plain text after it ($setCaretOffset). Once part of the bold is
    // deleted from there, what's typed next corrects it, so it's bold too. The keyboards of phones delete by
    // replacing the word they're composing, so this looks at the text, not at a delete command.
    editor.registerNodeTransform(TextNode, (node) => {
      const sel = $getSelection();
      const format = node.getFormat();
      if (!format || $isTokenNode(node) || !$isRangeSelection(sel) || !sel.isCollapsed() || sel.format === format) return;
      const size = node.getTextContentSize();
      if (sel.anchor.key !== node.getKey() || sel.anchor.offset !== size) return;
      const before = editor.getEditorState().read(() => $getNodeByKey(node.getKey())?.getTextContentSize() ?? 0);
      if (size < before) sel.setFormat(format);
    }),
    editor.registerCommand(
      FORMAT_TEXT_COMMAND,
      (format) => {
        if (raw) return true;
        const sel = $getSelection();
        if (!$isRangeSelection(sel)) return false;
        $addUpdateTag(HISTORY_PUSH_TAG);
        $formatText(sel, format);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    ),
    // A chip in the line being edited does what it does in a line being read: a link opens, a page link goes
    // to its page. The caret goes next to a chip by clicking beside it, or with the arrow keys.
    editor.registerCommand(
      CLICK_COMMAND,
      (e: MouseEvent) => {
        if (!live || e.button !== 0 || e.shiftKey || e.altKey || !window.getSelection()?.isCollapsed) return false;
        const node = $getNearestNodeFromDOMNode(e.target as Node);
        const el = node && editor.getElementByKey(node.getKey());
        if (!$isTokenNode(node) || !el) return false;
        e.preventDefault();
        openChip(node.chip(), e, el, blockId?.());
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    ),
    // right-click on a link or a tag: its menu, editing it right here in the editor (Inline.tsx does the same
    // for a line being read). Anywhere else in the line the browser's own menu stays (spelling, paste).
    editor.registerRootListener((root, prev) => {
      prev?.removeEventListener('contextmenu', onContextMenu);
      prev?.removeEventListener('auxclick', onAuxClick);
      if (!live) return;
      root?.addEventListener('contextmenu', onContextMenu);
      root?.addEventListener('auxclick', onAuxClick);
    }),
  );
}

/** ⌘E, ⌘⇧H and ⌘⇧S format; ⌘U does nothing, as Markdown has no underline. True when the key was one of them. */
export function formatKey(editor: LexicalEditor, e: KeyboardEvent): boolean {
  if (!(isMac ? e.metaKey : e.ctrlKey)) return false;
  const k = e.key.toLowerCase();
  const format = k === 'e' && !e.shiftKey ? 'code' : k === 'h' && e.shiftKey ? 'highlight' : k === 's' && e.shiftKey ? 'strikethrough' : null;
  if (!format && k !== 'u') return false;
  if (format) editor.dispatchCommand(FORMAT_TEXT_COMMAND, format);
  e.preventDefault();
  e.stopPropagation();
  return true;
}

/** a space typed straight after the one added with a link, date or tag would make two */
export function swallowSpace(editor: LexicalEditor, e: KeyboardEvent): boolean {
  if (autoSpaced !== editor || e.key === 'Shift') return false;
  autoSpaced = null;
  const ds = window.getSelection();
  const n = ds?.anchorNode;
  if (e.key !== ' ' || e.metaKey || e.ctrlKey || e.altKey || !ds?.isCollapsed || n?.nodeType !== Node.TEXT_NODE || n.textContent?.[ds.anchorOffset - 1] !== ' ') return false;
  e.preventDefault();
  return true;
}

/** Whether what's shown has to be read again from its Markdown: a mark was just closed, or a chip no longer matches. */
export function rereads(state: EditorState, md: string, before: string): boolean {
  const typed = before.slice(-1);
  // The last * of **bold** doesn't add a mark, it turns *bold* (read at the one before) into another: the
  // counts match, but the asterisks still showing no longer belong to the text.
  const closed =
    (/[ \])*`~=_}]/.test(typed) && structureCount(parseInline(md)) > state.read($editorStructureCount)) ||
    (/[*~=_]/.test(typed) && visibleText(md) !== state.read($getRootText));
  return closed || state.read(() => $staleChips(md));
}

/** Type `text` at the caret, as if from the keyboard. Selected words are never typed over: [[ makes them the link,
    and anything else goes after them. */
export function $typeText(text: string) {
  const s = $getSelection();
  if (!$isRangeSelection(s)) return;
  if (!s.isCollapsed()) {
    if (text === '[[' && $linkSelection(s)) return;
    const end = Math.max($getCaretOffset('anchor'), $getCaretOffset('focus'));
    $setCaretOffset(end);
    const after = $getSelection();
    if ($isRangeSelection(after)) after.insertText(' ' + text);
    return;
  }
  // menus that open only at a word start (#, @, /) need a space before them mid-word
  const before = s.anchor.getNode().getTextContent().slice(0, s.anchor.offset);
  s.insertText(/^[#@/]$/.test(text) && before && !/[\s(]$/.test(before) ? ' ' + text : text);
}

/** Paste words where the caret is. A link pasted over words makes them that link. */
export function $pasteWords(sel: RangeSelection, text: string) {
  const label = sel.getTextContent();
  const link = label && /^https?:\/\/\S+$/.test(text.trim()) ? linkMarkdown(label, text.trim()) : null;
  // Plain text inherits the current run. Keep pasted Markdown as source until
  // the whole line can be parsed, including any markup surrounding the paste.
  if (link) sel.insertRawText(link);
  else if (/[\t\n]/.test(text) || structureCount(parseInline(text))) sel.insertRawText(text);
  else sel.insertText(text);
  const { md, before } = $markdownSelection();
  $importMarkdown(md);
  $setCaretOffset(visibleText(before).length);
}

/** scroll the nearest scroll container just enough to show `el` (no-op when already visible) */
export function revealIfHidden(el: HTMLElement | null) {
  if (!el) return;
  const scroller = el.closest('.panel-scroll') as HTMLElement | null;
  if (!scroller) return;
  const r = el.getBoundingClientRect();
  const v = scroller.getBoundingClientRect();
  // what's visible ends above the on-screen keyboard and the touch editing bar, not at the scroller's edge
  const bottom = Math.min(v.bottom, visibleBottom());
  if (r.top < v.top) scroller.scrollTop -= v.top - r.top + 8;
  else if (r.bottom > bottom) scroller.scrollTop += r.bottom - bottom + 8;
}

/** The selected words become a link to the page of that name. False when they can't be one: they hold a chip or a
    line break, or characters a link can't. */
function $linkSelection(s: RangeSelection): boolean {
  const words = s.getTextContent();
  const title = words.trim();
  const nodes = s.getNodes().filter($isTextNode);
  if (!title || /[[\]|\n]/.test(title) || nodes.some((n) => n.isToken())) return false;
  const at = words.indexOf(title);
  const link = $createPageLinkNode(title);
  // bold words make a bold link; words of several styles, only what they share
  const [from, to] = s.isBackward() ? [s.focus, s.anchor] : [s.anchor, s.focus];
  const picked = (n: TextNode) => n.getTextContent().slice(n.getKey() === from.key ? from.offset : 0, n.getKey() === to.key ? to.offset : undefined);
  link.setFormat(nodes.filter((n) => picked(n).trim()).reduce((f, n) => f & n.getFormat(), ~0));
  $addUpdateTag(HISTORY_PUSH_TAG);
  s.insertNodes([$createTextNode(words.slice(0, at)), link, $createTextNode(words.slice(at + title.length))].filter((n) => n === link || n.getTextContentSize()));
  link.selectNext(0, 0);
  return true;
}

function $getRootText() {
  return $getRoot().getTextContent();
}

function $isEmpty(editor: LexicalEditor) {
  return editor.getEditorState().read(() => $getRoot().getTextContentSize() === 0);
}

export function onEdgeLine(editor: LexicalEditor, dir: -1 | 1): boolean {
  const root = editor.getRootElement();
  const sel = window.getSelection();
  if (!root || !sel || !sel.rangeCount) return true;
  const range = sel.getRangeAt(0).cloneRange();
  let rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    // empty line or caret at a node boundary: measure with a temporary marker
    const span = document.createElement('span');
    span.textContent = '​';
    range.insertNode(span);
    rect = span.getBoundingClientRect();
    span.remove();
    root.normalize();
  }
  const rr = root.getBoundingClientRect();
  const lh = parseFloat(getComputedStyle(root).lineHeight) || 22;
  return dir < 0 ? rect.top - rr.top < lh * 0.75 : rr.bottom - rect.bottom < lh * 0.75;
}

/**
 * ← and → step over a chip as over one character. Left to the browser, the caret walked through the chip's
 * letters, and a key typed inside a chip replaces the whole chip (a token node), so "a [[Page]] b", →→→ and
 * a letter lost the link.
 */
export function $stepOverChip(dir: -1 | 1): boolean {
  // the caret as the DOM has it: Lexical's selection can lag a quick run of key presses
  const ds = window.getSelection();
  const s = $getSelection();
  if (!ds?.isCollapsed || !ds.anchorNode || !$isRangeSelection(s)) return false;
  const dom = ds.anchorNode.nodeType === Node.TEXT_NODE ? $getNearestNodeFromDOMNode(ds.anchorNode) : null;
  const node = dom ?? s.anchor.getNode();
  const at = dom ? ds.anchorOffset : s.anchor.offset;
  let chip: LexicalNode | null = null;
  if ($isTokenNode(node)) {
    // inside a chip, or at its edge: at the edge it's heading away from, the caret is already beside it
    if (dir < 0 ? at === 0 : at >= node.getTextContentSize()) return false;
    chip = node;
  } else if ($isTextNode(node)) {
    if (dir > 0 && at === node.getTextContentSize()) chip = node.getNextSibling();
    if (dir < 0 && at === 0) chip = node.getPreviousSibling();
  } else if ($isElementNode(node)) chip = node.getChildAtIndex(dir > 0 ? at : at - 1);
  if (!$isTokenNode(chip)) return false;
  if (dir > 0) chip.selectNext(0, 0);
  else chip.selectPrevious();
  return true;
}

function $editPosition(key: string, b: Block): Editing {
  const sel = $getSelection();
  const focus = $isRangeSelection(sel) && !sel.isCollapsed() ? $getCaretOffset('focus') : undefined;
  return { key, blockId: b.id, caret: $getCaretOffset(), focus };
}

function $paste(data: DataTransfer, b: Block, key: string, raw: boolean) {
  const ws = app.editorWorkspace(key);
  const files = [...data.files];
  const cells = raw ? null : copiedCells(data);
  if (files.length && !cells) {
    if (ws !== app.ws) {
      app.toast({ title: 'Personal instructions don’t support file uploads.' });
      return;
    }
    // the files go under this line, and the caret stays where it is
    attach(files, { kind: 'lines', pageId: b.pageId, parentId: b.parentId, after: b.id });
    return;
  }
  const sel = $getSelection();
  if (raw) return void ($isRangeSelection(sel) && sel.insertRawText(data.getData('text/plain')));
  const text = cells ?? data.getData('text/plain');
  if (!text || !$isRangeSelection(sel)) return;

  const link = !sel.isCollapsed() && /^https?:\/\/\S+$/.test(text.trim());
  if (link || !text.includes('\n')) return void $pasteWords(sel, text);

  const nodes = ws === app.ws ? parseMarkdown(text).nodes : instructionNodes(text);
  if (!nodes.length) return;
  const { md, before, after, selected } = $markdownSelection();
  const h = outliners.get(key);
  // A caret between words splits the line around what's pasted, as a selection does. Not in a {{query …}} or
  // {{embed …}}, which breaking would spoil, nor in a list of results, which doesn't show the lines it would make.
  const inMacro = before.lastIndexOf('{{') > before.lastIndexOf('}}') && after.includes('}}');
  const caretInside = !selected && !!after.trim() && !inMacro && !h?.filtered && !hasFileOrHtml(b);
  const isRoot = !!h?.includeRoot && h.rootId === b.id;
  // at the very start there's nothing to split: the lines go above, and this one stays as it is
  if (caretInside && !before.trim() && !isRoot) {
    const sibs = ws.store.childrenOf(b.pageId, b.parentId);
    const i = sibs.findIndex((x) => x.id === b.id);
    return void app.recordEdit($editPosition(key, b), () => {
      ws.insertNodes(b.pageId, nodes, { parentId: b.parentId, after: i > 0 ? sibs[i - 1].id : null });
      focusBlock(key, b.id, 0);
    });
  }
  const between = caretInside && !!before.trim();
  const replace = !hasFileOrHtml(b) && (selected || between || !md.trim());
  const partial = replace && (selected || between) && !!(before || after);
  const joins = (n: MdNode) => n.type === 'text' && !textTable(n.text);
  let caret = -1;
  if (partial) {
    // A selection can cut through a line. Attach its two surviving ends to
    // ordinary text, but keep them out of pasted code, tables, images and other blocks.
    if (before) {
      if (joins(nodes[0])) nodes[0].text = joinText(before, nodes[0].text);
      else nodes.unshift({ type: 'text', text: before, children: [] });
    }
    if (after) {
      const last = nodes.at(-1)!;
      if (joins(last)) {
        caret = visibleText(last.text).length;
        last.text = joinText(last.text, after);
      } else {
        nodes.push({ type: 'text', text: after, children: [] });
        caret = 0;
      }
    }
  }

  return app.recordEdit($editPosition(key, b), () => {
    const first = nodes[0];
    if (replace) {
      // Keep the original task, heading, etc. when only part of its text changed.
      const patch = partial && first.type === 'text' ? { text: first.text } : {
        text: first.text, type: first.type, level: first.level ?? null,
        status: first.type === 'task' ? (first.status ?? 'todo') : null,
        lang: first.lang ?? null, url: first.url ?? null, html: first.html ?? null,
      };
      ws.updateBlock(b.id, patch);
      if (first.children.length && !isRoot) ws.insertNodes(b.pageId, first.children, { parentId: b.id });
    }
    // the line a view is zoomed to has no lines beside it there: what's pasted goes first under it
    const rest = replace ? [...(isRoot ? first.children : []), ...nodes.slice(1)] : nodes;
    if (rest.length) {
      const parentId = isRoot ? b.id : b.parentId;
      const created = ws.insertNodes(b.pageId, rest, { parentId, after: isRoot ? null : b.id });
      const last = created.findLast(x => x.parentId === parentId);
      // a list of results doesn't show the lines added after this one: the caret stays where it can be seen
      if (outliners.get(key)?.filtered) focusBlock(key, b.id, -1);
      else if (last) focusPasted(key, last, caret);
      return;
    }
    if (textTable(first.text) && !h?.filtered) return void focusPasted(key, ws.store.block(b.id)!, caret);
    focusBlock(key, b.id, caret);
    return { text: first.text, type: first.type, caret };
  });
}

// ---------------- typeahead: [[ (( # @ / ----------------

class Opt extends MenuOption {
  /** the header above this row: it's the first of a section */
  head?: string;
  /** a rule above this row: it's an action, not one more of the rows before it */
  sep?: boolean;
  /** quieter than the rows around it: a page that's archived */
  dim?: boolean;
  constructor(
    key: string,
    public label: React.ReactNode,
    public icon2: string | undefined,
    public sub: React.ReactNode | undefined,
    public apply: (node: TextNode | null) => void,
  ) {
    super(key);
  }
}

/** The x a run of up/down presses keeps the caret at, as on any text field; another key or a click ends it. */
let goalX: number | null = null;
if (typeof document !== 'undefined') document.addEventListener('pointerdown', () => (goalX = null), true);

/** where the caret is on screen, or null when it isn't in this editor */
export function caretX(root: HTMLElement | null): number | null {
  const ds = window.getSelection();
  if (!root || !ds?.rangeCount || !root.contains(ds.anchorNode)) return null;
  const r = ds.getRangeAt(0);
  const rect = r.getClientRects()[0] ?? r.getBoundingClientRect();
  // an empty line has no text to measure: its start is where a caret would be
  return rect && (rect.width || rect.height) ? rect.left : root.getBoundingClientRect().left;
}

/** Put the caret at x on this editor's first visual line, or its last (`last`): where the browser would put it
    moving up or down within one text field. On a chip (a date, a link) it goes before or after it, whichever
    is nearer. Lines with nothing to measure keep the caret they were given. */
function caretToX(editor: LexicalEditor, x: number, last: boolean) {
  const root = editor.getRootElement();
  if (!root) return;
  const all = document.createRange();
  all.selectNodeContents(root);
  const rects = [...all.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  if (!rects.length) return;
  const line = last ? rects[rects.length - 1] : rects[0];
  const y = line.top + line.height / 2;
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  let node: Node | null = null;
  let offset = 0;
  const pos = doc.caretPositionFromPoint?.(x, y);
  if (pos) (node = pos.offsetNode), (offset = pos.offset);
  else {
    const r = document.caretRangeFromPoint?.(x, y);
    if (r) (node = r.startContainer), (offset = r.startOffset);
  }
  if (!node || node.nodeType !== Node.TEXT_NODE || !root.contains(node)) return;
  const dom = node;
  editor.update(
    () => {
      const n = $getNearestNodeFromDOMNode(dom);
      if (!$isTextNode(n)) return;
      const len = n.getTextContentSize();
      const at = n.isToken() ? (offset * 2 < len ? 0 : len) : Math.min(offset, len);
      n.select(at, at);
    },
    { tag: SKIP_SCROLL_INTO_VIEW_TAG },
  );
}

/** Whether the caret is in inline code: the text it's in, or the text about to be typed, is code. */
function $caretInCode(): boolean {
  const s = $getSelection();
  if (!$isRangeSelection(s)) return false;
  const n = s.anchor.getNode();
  return s.hasFormat('code') || ($isTextNode(n) && n.hasFormat('code'));
}

/** set by insertToken when it adds the space after a token, so the editor can swallow a space typed next */
let addedSpace = false;
/** the editor whose last edit was a token followed by the space insertToken added; a click anywhere ends it */
let autoSpaced: LexicalEditor | null = null;
if (typeof document !== 'undefined') document.addEventListener('pointerdown', () => (autoSpaced = null), true);

/** Replace the typed trigger with a token (link, date, tag…) and put the caret after a space following it. The
    text after it may begin with a space already (a link inserted mid-line): then the caret goes after that one. */
function insertToken(node: TextNode | null, make: () => LexicalNode) {
  const tok = make();
  if (node) node.replace(tok);
  else $insertNodes([tok]);
  const next = tok.getNextSibling();
  if ($isTextNode(next) && /^\s/.test(next.getTextContent())) {
    next.select(1, 1);
    return;
  }
  const space = $createTextNode(' ');
  tok.insertAfter(space);
  space.select(1, 1);
  addedSpace = true;
}

function insertText(node: TextNode | null, text: string, caret = text.length) {
  const t = $createTextNode(text);
  if (node) node.replace(t);
  else $insertNodes([t]);
  t.select(caret, caret);
}

/** Close the gap left by a tag or command without joining the words either side. */
function $removeWithGap(node: TextNode) {
  const prev = node.getPreviousSibling();
  const next = node.getNextSibling();
  const plain = (n: LexicalNode | null): n is TextNode => $isTextNode(n) && !$isTokenNode(n);
  const edge = (n: LexicalNode | null) => (n && !$isLineBreakNode(n) ? 'x' : '');
  const before = plain(prev) ? prev.getTextContent() : edge(prev);
  const after = plain(next) ? next.getTextContent() : edge(next);
  const [b, a] = closeGap(before, after);
  if (plain(prev) && b !== before) prev.setTextContent(b);
  if (plain(next) && a !== after) next.setTextContent(a);
  if (plain(prev)) prev.select(b.length, b.length);
  else if (plain(next)) next.select(0, 0);
  else node.selectPrevious();
  node.remove();
}

function removeNode(node: TextNode | null) {
  node?.remove();
}

/**
 * The `[[`, `((`, `#` and `@` menus (and, in a line, `/`). `block` is the line being edited; without one (a
 * comment being written) the menus that act on a line, `/` and scheduling, aren't offered.
 */
export function Typeahead({ block: b = null, instanceKey, menuOpen }: { block?: Block | null; instanceKey: string; menuOpen: React.MutableRefObject<boolean> }) {
  const [editor] = useLexicalComposerContext();
  const [match, setMatch] = useState<{ kind: Kind; q: string } | null>(null);
  const kindRef = useRef<Kind>('page');

  const options = useMemo(() => (match ? buildOptions(match.kind, match.q, b, instanceKey, editor) : []), [match, b, instanceKey, editor]);

  return (
    <LexicalTypeaheadMenuPlugin<Opt>
      options={options}
      triggerFn={(text) => {
        const t = detectTrigger(text, $caretInCode());
        if (!t) return null;
        if (t.kind === 'slash' && (!b || (t.matchingString && !slashItems(t.matchingString, b, instanceKey).length))) return null;
        kindRef.current = t.kind;
        return t;
      }}
      // `menuOpen` is whether rows are on screen (TypeaheadMenu sets it), so Enter and the arrows are the menu's
      // only then. The plugin's own onOpen also comes for a menu with no rows, and has no onClose when the
      // trigger is typed past before the menu could render.
      onQueryChange={(q) => {
        if (q === null) menuOpen.current = false;
        setMatch(q === null ? null : { kind: kindRef.current, q });
      }}
      onClose={() => {
        menuOpen.current = false;
        setMatch(null);
      }}
      onSelectOption={(opt, node, close) => {
        // the plugin calls this inside an update, so this one runs later: check for the added space in it
        editor.update(() => {
          addedSpace = false;
          opt.apply(node);
          if (addedSpace) autoSpaced = editor;
        });
        close();
      }}
      anchorClassName="typeahead-anchor"
      menuRenderFn={(anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex, options: opts }) =>
        anchor.current && opts.length
          ? createPortal(<TypeaheadMenu editor={editor} anchor={anchor.current} rows={opts} selectedIndex={selectedIndex} onHover={setHighlightedIndex} onPick={selectOptionAndCleanUp} showing={menuOpen} />, anchor.current)
          : null
      }
    />
  );
}

/** the pages the [[ # and @ menus look through: every page but the journal's days, which dates stand for */
const notJournal = (p: Page) => !p.journalDate;
/** the # and @ menus leave archived pages out too (shared/archive.ts) */
const menuPage = (p: Page) => notJournal(p) && isListed(p);

/** the [[ menu's pages: nothing typed, the ones changed last; otherwise the ones whose title has every word.
    `archived` looks through the archived pages instead, which [[ offers only when nothing else matches. */
function searchPages(q: string, limit = 8, archived = false): { item: Page; match: NameMatch | null }[] {
  const offered = (p: Page) => notJournal(p) && !p.archivedAt === !archived;
  if (!q.trim())
    return archived
      ? []
      : app.store
          .livePages()
          .filter(offered)
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, limit)
          .map((item) => ({ item, match: null }));
  return rankPages(q, { limit, filter: offered });
}

/** How many times a line's text has this tag (lower case). */
function tagUses(text: string, tag: string): number {
  const count = (nodes: Inline[]): number => nodes.reduce((n, x) => n + (x.t === 'tag' && x.v.toLowerCase() === tag ? 1 : 'c' in x ? count(x.c) : 0), 0);
  return text.toLowerCase().includes('#' + tag) ? count(parseInline(text)) : 0;
}

/** Where the last `chars` characters before the caret are on screen: the trigger a menu was opened with. */
function triggerRect(editor: LexicalEditor, chars: number): DOMRect {
  const ds = window.getSelection();
  const n = ds?.anchorNode;
  if (ds && n?.nodeType === Node.TEXT_NODE && chars > 0 && ds.anchorOffset >= chars) {
    const r = document.createRange();
    r.setStart(n, ds.anchorOffset - chars);
    r.setEnd(n, ds.anchorOffset);
    const rect = r.getBoundingClientRect();
    if (rect.height) return rect;
  }
  return editor.getRootElement()!.getBoundingClientRect();
}

/** "Pick a date…": the typed @ goes, the date picker opens where it was, and the day picked lands at the caret
    as a date. Closing the picker without picking gives the line its caret back. */
function pickDate(editor: LexicalEditor, node: TextNode | null) {
  const typed = node?.getTextContentSize() ?? 0;
  const anchor = triggerRect(editor, typed);
  const at = $getCaretOffset() - typed;
  removeNode(node);
  let picked = false;
  // once this edit is on screen: the picker takes the keyboard, and the edit's own selection would take it back
  setTimeout(() =>
    openDatePicker({
      anchor,
      allowClear: false,
      onPick: (d) => {
        if (!d) return;
        picked = true;
        editor.update(
          () => {
            $setCaretOffset(at);
            addedSpace = false;
            insertToken(null, () => $createDateNode(d.date, d.time ?? null, dateLabel(d.date, d.time)));
            if (addedSpace) autoSpaced = editor;
          },
          { tag: SKIP_SCROLL_INTO_VIEW_TAG },
        );
        editor.focus();
      },
      onClose: () => {
        if (picked) return;
        editor.update(() => $setCaretOffset(at), { tag: ['import', SKIP_SCROLL_INTO_VIEW_TAG] });
        editor.focus();
      },
    }),
  );
}

type SlashRun = (b: Block, key: string, node: TextNode | null) => void;
const typeChange = (patch: Partial<Block>): SlashRun => (b, key, node) => {
  const ws = app.editorWorkspace(key);
  removeNode(node);
  setTimeout(() => ws.updateBlock(b.id, patch), 0);
};

const SLASH: { id: string; label: string; icon: string; keywords?: string; run: SlashRun }[] = [
  { id: 'task', label: 'Task', icon: 'ti-checkbox', keywords: 'todo checkbox', run: typeChange({ type: 'task', status: 'todo' }) },
  { id: 'task-list', label: 'Task list', icon: 'ti-list-check', keywords: 'progress quest log checklist', run: typeChange({ type: 'heading', level: 3, taskProgress: 'top', status: null }) },
  {
    id: 'columns', label: 'Two columns', icon: 'ti-layout-columns', keywords: 'side by side notes tasks',
    run: (b, key, node) => {
      removeNode(node);
      setTimeout(() => startColumns(key, b.id), 0);
    },
  },
  {
    id: 'section', label: 'Illustrated section', icon: 'ti-photo', keywords: 'landscape illustration heading group banner',
    run: (b, key, node) => {
      removeNode(node);
      setTimeout(() => startSection(key, b.id), 0);
    },
  },
  { id: 'h1', label: 'Heading 1', icon: 'ti-h-1', keywords: 'title', run: typeChange({ type: 'heading', level: 1 }) },
  { id: 'h2', label: 'Heading 2', icon: 'ti-h-2', run: typeChange({ type: 'heading', level: 2 }) },
  { id: 'h3', label: 'Heading 3', icon: 'ti-h-3', run: typeChange({ type: 'heading', level: 3 }) },
  { id: 'text', label: 'Text', icon: 'ti-letter-t', keywords: 'plain paragraph', run: typeChange({ type: 'text', status: null, level: null }) },
  { id: 'num', label: 'Numbered list', icon: 'ti-list-numbers', keywords: 'ordered', run: typeChange({ type: 'numbered' }) },
  { id: 'quote', label: 'Quote', icon: 'ti-quote', run: typeChange({ type: 'quote' }) },
  { id: 'note', label: 'Callout: note', icon: 'ti-info-square-rounded', keywords: 'info block', run: typeChange({ type: 'callout', lang: 'note' }) },
  { id: 'warning', label: 'Callout: warning', icon: 'ti-alert-triangle', keywords: 'block', run: typeChange({ type: 'callout', lang: 'warning' }) },
  { id: 'code', label: 'Code block', icon: 'ti-code', run: typeChange({ type: 'code' }) },
  // a code block the app draws: rows of “label: value” as a chart
  { id: 'chart', label: 'Chart', icon: 'ti-chart-bar', keywords: 'graph bar line column plot data', run: typeChange({ type: 'code', lang: 'chart' }) },
  { id: 'table', label: 'Table', icon: 'ti-table', keywords: 'csv grid rows columns data', run: (b, key, node) => (removeNode(node), void setTimeout(() => insertTable(key, b.id), 0)) },
  {
    id: 'artifact',
    label: 'HTML Artifact',
    icon: 'ti-app-window',
    keywords: 'html widget interactive embed sandbox',
    run: (b, key, n) => {
      removeNode(n);
      const latest = app.store.block(b.id) ?? b;
      const title = latest.text.replace(/\/[\w -]*$/, '').trim() || 'Artifact';
      app.ws.updateBlock(b.id, { type: 'artifact', text: title, html: latest.html || STARTER_ARTIFACT_HTML }, 'artifact');
      app.select(key, [b.id]);
    },
  },
  {
    id: 'divider',
    label: 'Divider',
    icon: 'ti-separator',
    keywords: 'hr line',
    run: (b, key, node) => {
      if (!node) return;
      $removeWithGap(node);
      const caret = $getCaretOffset();
      // Let Lexical commit removal of the command before reading the line.
      setTimeout(() => {
        if (!outliners.has(key)) return;
        const line = app.editorWorkspace(key).store.block(b.id);
        if (line) insertDivider(key, line, caret);
      }, 0);
    },
  },
  { id: 'link', label: 'Page link', icon: 'ti-file-symlink', keywords: '[[ reference', run: (_b, _k, n) => insertText(n, '[[') },
  { id: 'ref', label: 'Block reference', icon: 'ti-link', keywords: '((', run: (_b, _k, n) => insertText(n, '((') },
  { id: 'embedp', label: 'Embed page', icon: 'ti-arrows-join', keywords: 'transclude transclusion', run: (_b, _k, n) => insertText(n, '{{embed [[]]}}', 10) },
  { id: 'embedb', label: 'Embed block', icon: 'ti-arrows-join-2', keywords: 'transclude transclusion', run: (_b, _k, n) => insertText(n, '{{embed (())}}', 10) },
  { id: 'query', label: 'Live query', icon: 'ti-filter', keywords: 'search results dashboard', run: (_b, _k, n) => insertText(n, '{{query @todo}}', '{{query @todo'.length) },
  { id: 'today', label: 'Today', icon: 'ti-calendar', keywords: 'date', run: (_b, _k, n) => insertToken(n, () => $createDateNode(todayIso(), null, dateLabel(todayIso()))) },
  { id: 'tomorrow', label: 'Tomorrow', icon: 'ti-calendar-plus', keywords: 'date', run: (_b, _k, n) => { const d = iso(addDays(today(), 1)); insertToken(n, () => $createDateNode(d, null, dateLabel(d))); } },
  { id: 'date', label: 'Date…', icon: 'ti-calendar-search', keywords: 'pick', run: (_b, _k, n) => insertText(n, '@') },
  { id: 'image', label: 'Image or file', icon: 'ti-photo', keywords: 'upload attachment media', run: (b, key, n) => (removeNode(n), setTimeout(() => pickFile(b, key), 0)) },
  { id: 'youtube', label: 'Video (YouTube, Vimeo, Loom or a file’s address)', icon: 'ti-brand-youtube', keywords: 'video embed movie player', run: (_b, _k, n) => insertText(n, '{{video }}', 8) },
  { id: 'iframe', label: 'Web page embed', icon: 'ti-world', keywords: 'iframe frame site figma embed', run: (_b, _k, n) => insertText(n, '{{iframe https://}}', 17) },
  { id: 'calc', label: 'Calculation', icon: 'ti-math', keywords: 'math sum', run: (_b, _k, n) => insertText(n, '` =`', 1) },
  { id: 'schedule', label: 'Schedule for today', icon: 'ti-calendar-plus', keywords: 'journal plan', run: (b, _k, n) => (removeNode(n), setTimeout(() => scheduleToday(b), 0)) },
];

const PRIVATE_COMMANDS = new Set(['task', 'h1', 'h2', 'h3', 'text', 'num', 'quote', 'note', 'warning', 'code', 'divider', 'link', 'ref', 'today', 'tomorrow', 'date']);

function slashItems(q: string, b: Block, key: string) {
  const personal = isPrivateOutline(key);
  const all = [
    ...SLASH.filter(item => {
      if (personal) return PRIVATE_COMMANDS.has(item.id);
      if (item.id === 'columns') return canStartColumns(key, b);
      if (item.id === 'divider') return !outliners.get(key)?.filtered;
      if (item.id === 'section') {
        const outline = outliners.get(key);
        return outline?.canGroup && outline.rootId !== b.id && !b.illustration;
      }
      return true;
    }),
    ...(personal ? [] : [...pluginHost.slashCommands.values()]).map((c) => ({
      id: 'plugin:' + c.label,
      label: c.label,
      icon: c.icon ?? 'ti-puzzle',
      keywords: c.description ?? '',
      run: ((b, _k, n) => {
        removeNode(n);
        setTimeout(() => c.onSelected(pluginHost.slashContext(app.store.block(b.id) ?? b)), 0);
      }) as SlashRun,
    })),
  ];
  if (!q) return all;
  return all
    .map((c) => ({ c, s: Math.max(fuzzyScore(q, c.label), fuzzyScore(q, c.keywords ?? '') - 50) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.c);
}

function pickFile(b: Block, key: string) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.onchange = () => {
    // the line /image was typed in becomes the first file when it's empty; the rest go under it
    if (!attach(input.files ?? [], { kind: 'lines', pageId: b.pageId, parentId: b.parentId, after: b.id, replace: b.id }).length) return;
    // the line is now the image (or file): show it, selected, rather than an editor for its caption
    if (app.store.block(b.id)?.type !== 'text') {
      if (app.ui.get().editing?.blockId === b.id) app.ui.update({ editing: null });
      app.select(key, [b.id]);
    } else focusBlock(key, b.id, -1);
  };
  input.click();
}

/** what a menu offers for what's typed; exported for its tests */
export function buildOptions(kind: Kind, q: string, b: Block | null, key: string, editor: LexicalEditor): Opt[] {
  const out: Opt[] = [];
  /** rows under a header; a section with no rows doesn't show */
  const section = (head: string, rows: Opt[]) => {
    if (rows.length) rows[0].head = head;
    out.push(...rows);
  };
  /** a row that does something rather than insert something: set apart from the rows above it */
  const action = (row: Opt) => {
    row.sep = out.length > 0;
    out.push(row);
  };
  const page = (title: string) => (n: TextNode | null) => insertToken(n, () => $createPageLinkNode(title));
  switch (kind) {
    case 'page': {
      // archived pages only when nothing else matches, under their own header (shared/archive.ts)
      const hits = searchPages(q);
      const archived = hits.length ? [] : searchPages(q, 8, true);
      const opt = ({ item: p, match }: { item: Page; match: NameMatch | null }) => new Opt(p.id, <Hit text={p.title} match={match} />, pageIcon(p), app.store.collection(p.collectionId)?.name, page(p.title));
      for (const r of hits) out.push(opt(r));
      section('Archived', archived.map((r) => Object.assign(opt(r), { dim: true })));
      if (!isPrivateOutline(key) && q.trim() && !app.store.pageByTitle(q.trim())) out.push(new Opt('new', `New page “${q.trim()}”`, 'ti-plus', undefined, page(q.trim())));
      break;
    }
    case 'block': {
      // lines with every word, the best matches first and then the recent ones, each with its page's name
      for (const { block: blk, page: pg, text, match } of rankLines(q, { exclude: b?.id, limit: 12 })) {
        const label = text.slice(0, 80);
        out.push(new Opt(blk.id, <Hit text={label} match={match} />, blk.type === 'task' ? 'ti-checkbox' : 'ti-point', pageTitle(pg), (node) => insertToken(node, () => $createBlockRefNode(blk.id, blockRefLabel(blk.id)))));
      }
      break;
    }
    case 'tag': {
      const ql = q.toLowerCase();
      // the tag being typed is already in this line's text: it only counts as a tag if another line has it
      const all = ql && b && tagUses(b.text ?? '', ql) === 1 ? app.store.allTags().flatMap((x) => (x.tag !== ql ? [x] : x.count > 1 ? [{ ...x, count: x.count - 1 }] : [])) : app.store.allTags();
      const names = new Set(all.map((x) => x.tag));
      const tags = rankTags(q, all, 8);
      for (const { item: x, match } of tags) out.push(new Opt('t' + x.tag, <Hit text={'#' + x.tag} match={match} from={-1} />, 'ti-hash', String(x.count), (n) => insertToken(n, () => $createTagNode(x.tag))));
      // a page's title can be made a tag, but it isn't one: offered after the tags, once something is typed
      const pages = q ? rankPages(q, { limit: 3 + names.size, loose: false, filter: menuPage }).filter((r) => !names.has(r.item.title.toLowerCase())).slice(0, 3) : [];
      const fresh = q && !names.has(ql) ? new Opt('newtag', '#' + q, 'ti-plus', 'new tag', (n) => insertToken(n, () => $createTagNode(q))) : null;
      // With no tag to complete, Enter keeps the tag as typed rather than take a page that only contains it.
      const typedFirst = !!fresh && !tags.length && pages[0]?.item.title.toLowerCase() !== ql;
      if (fresh && typedFirst) out.push(fresh);
      section('Pages', pages.map(({ item: p, match }) => new Opt('p' + p.id, <Hit text={'#' + p.title} match={match} from={-1} />, pageIcon(p), app.store.collection(p.collectionId)?.name, (n) => insertToken(n, () => $createTagNode(p.title)))));
      if (fresh && !typedFirst) action(fresh);
      break;
    }
    case 'at': {
      const typed = q.trim();
      // more than one word may be the rest of the sentence: then only what's really there is offered
      const words = /\s/.test(typed);
      const r = typed ? parseDate(typed.toLowerCase()) : null;
      const date = (ds: string, tm: string | null = null) => (n: TextNode | null) => insertToken(n, () => $createDateNode(ds, tm, dateLabel(ds, tm)));
      const dates: Opt[] = [];
      if (r) {
        const tm = r.time ? `${String(Math.floor(r.time.from / 60)).padStart(2, '0')}:${String(r.time.from % 60).padStart(2, '0')}` : null;
        const label = r.from === r.to ? formatDate(r.from, { weekday: true }) : `${formatDate(r.from)} – ${formatDate(r.to)}`;
        dates.push(new Opt('date', label, 'ti-calendar', r.from + (tm ? ' ' + tm : ''), date(r.from, tm)));
      }
      if (!typed) {
        for (const [lbl, d] of [['Today', 0], ['Tomorrow', 1], ['Next week', 7]] as const) {
          const ds = iso(addDays(today(), d));
          dates.push(new Opt('d' + d, lbl, 'ti-calendar', formatDate(ds, { relative: false, weekday: true }), date(ds)));
        }
        dates.push(new Opt('pick', 'Pick a date…', 'ti-calendar-search', undefined, (n) => pickDate(editor, n)));
      }
      section('Dates', dates);
      const members = app.members();
      // A mention stores only a handle. Leave ambiguous agents to the thread picker.
      const mention = (group: string, options: typeof members, icon: string) => {
        const hits = typed ? rankTitles(typed, options, m => `${m.name} @${m.handle}`, 5, { loose: false }) : options.slice(0, 5).map(item => ({ item, match: null }));
        section(group, hits.map(({ item: m, match }) => new Opt('m' + m.id, <Hit text={m.name} match={match} />, icon, '@' + m.handle, n => insertToken(n, () => $createMentionNode(m.handle, '@' + m.name)))));
      };
      mention('People', members.filter(m => !m.isAgent), 'ti-user');
      if (key === 'comment') mention('Agents', mentionableAssignees(members).filter(m => m.isAgent), 'ti-sparkles');
      // pages belong to [[: here they show once something is typed, and only real matches when that's a date
      const pages = (typed ? rankPages(typed, { limit: 5, loose: !r && !words, filter: menuPage }) : []).map(({ item: p, match }) => new Opt('p' + p.id, <Hit text={p.title} match={match} />, pageIcon(p), app.store.collection(p.collectionId)?.name, page(p.title)));
      if (!isPrivateOutline(key) && typed && !r && !words && !app.store.pageByTitle(typed)) pages.push(new Opt('newp', `New page “${typed}”`, 'ti-plus', undefined, page(typed)));
      section('Pages', pages);
      if (b && !isPrivateOutline(key) && (!typed || (b.type === 'task' && (!words || 'schedule for today'.startsWith(typed.toLowerCase()))))) action(new Opt('sched', 'Schedule for today', 'ti-calendar-plus', undefined, (n) => (removeNode(n), setTimeout(() => scheduleToday(app.store.block(b.id) ?? b), 0))));
      break;
    }
    case 'slash':
      if (b) for (const c of slashItems(q, b, key).slice(0, 14)) out.push(new Opt(c.id, c.label, c.icon, undefined, (n) => c.run(b, key, n)));
      break;
  }
  return out;
}
