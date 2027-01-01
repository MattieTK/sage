// Where a comment is written: the same editor a line uses, so `[[`, `((`, `#` and `@` complete as they do
// in a line and what's typed is stored as the same markdown. Enter sends; ⇧Enter starts a new line.
// The buttons under it type those for someone who doesn't know them: each one opens the menu it names.
import { useEffect, useMemo, useRef, useState } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { COMMAND_PRIORITY_HIGH, KEY_ENTER_COMMAND, KEY_ESCAPE_COMMAND, $getRoot, $getSelection, $isRangeSelection } from 'lexical';
import { app } from '../../client/app';
import { useObservable } from '../../client/observable';
import { mentionedAssignees } from '../../../shared/comments';
import { THEME, Typeahead } from '../outliner/BlockEditor';
import { TOKEN_NODES } from '../outliner/lexical/nodes';
import { $exportMarkdown, $importMarkdown } from '../outliner/lexical/bridge';

export interface ComposerProps {
  placeholder: string;
  submitLabel: string;
  onSubmit: (text: string, assignee?: string) => void;
  /** shown as a button, and what Esc does; without it Esc only lets go of the thread (`onLeave`) */
  onCancel?: () => void;
  /** Esc with nothing to cancel */
  onLeave?: () => void;
  /** the comment being edited */
  initial?: string;
  /** take the keyboard when it appears */
  autoFocus?: boolean;
  /** its height changed (the margin places its cards again) */
  onResize?: () => void;
}

/** what the buttons type: the characters that open each of the editor's menus */
const TOOLS = [
  { type: '@', icon: 'ti-at', label: 'Mention someone, or add a date' },
  { type: '[[', icon: 'ti-file-symlink', label: 'Link a page' },
  { type: '#', icon: 'ti-hash', label: 'Add a tag' },
] as const;

export function Composer(props: ComposerProps) {
  const initialConfig = useMemo(
    () => ({
      namespace: 'sage-comment',
      theme: THEME,
      nodes: TOKEN_NODES,
      onError: (e: Error) => console.error(e),
      editorState: () => $importMarkdown(props.initial ?? ''),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return (
    <LexicalComposer initialConfig={initialConfig}>
      <Inner {...props} />
    </LexicalComposer>
  );
}

function Inner({ placeholder, submitLabel, onSubmit, onCancel, onLeave, initial, autoFocus, onResize }: ComposerProps) {
  const [editor] = useLexicalComposerContext();
  const menuOpen = useRef(false);
  const [empty, setEmpty] = useState(!initial?.trim());
  useObservable(app.sync, s => s.members);
  const [draft, setDraft] = useState('');
  const [choice, setChoice] = useState<string>();
  const offers = mentionedAssignees(draft, app.members());
  const latest = useRef({ onSubmit, onCancel, onLeave, onResize });
  latest.current = { onSubmit, onCancel, onLeave, onResize };

  const send = () => {
    const text = editor.getEditorState().read(() => $exportMarkdown()).trim();
    if (!text) return false;
    const assignee = choice && mentionedAssignees(text, app.members()).some(m => m.id === choice) ? choice : undefined;
    latest.current.onSubmit(text, assignee);
    setChoice(undefined);
    editor.update(() => $importMarkdown(''));
    return true;
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    const offs = [
      editor.registerUpdateListener(({ editorState }) => {
        editorState.read(() => {
          const text = $getRoot().getTextContent();
          if (initial === undefined) setDraft(text.includes('@') ? $exportMarkdown() : '');
          setEmpty(!text.trim());
        });
        latest.current.onResize?.();
      }),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (e: KeyboardEvent | null) => {
          // Enter picks from a menu that's open, and confirms a word being composed (an IME)
          if (menuOpen.current || e?.isComposing) return false;
          if (e?.shiftKey) return false;
          e?.preventDefault();
          sendRef.current();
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
          if (latest.current.onCancel) latest.current.onCancel();
          else latest.current.onLeave?.();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    ];
    return () => offs.forEach((off) => off());
  }, [editor, initial]);

  /** type a menu's opening characters at the caret (after a space, where they'd otherwise join a word) */
  const open = (chars: string) => {
    editor.update(() => {
      let sel = $getSelection();
      if (!$isRangeSelection(sel)) {
        $getRoot().selectEnd();
        sel = $getSelection();
      }
      if (!$isRangeSelection(sel)) return;
      const node = sel.anchor.getNode();
      const before = node.getTextContent().slice(0, sel.anchor.type === 'text' ? sel.anchor.offset : 0);
      sel.insertText((before && !/\s$/.test(before) ? ' ' : '') + chars);
    });
    editor.focus();
  };

  useEffect(() => {
    if (!autoFocus) return;
    // after the press that opened it is over, so the line it came from doesn't take the keyboard back
    const t = setTimeout(() => editor.focus(undefined, { defaultSelection: 'rootEnd' }), 0);
    return () => clearTimeout(t);
  }, [editor, autoFocus]);

  return (
    <div className="ccomposer">
      <div className="ccomposer-box">
        <RichTextPlugin
          contentEditable={<ContentEditable className="ccomposer-input" aria-label={placeholder} aria-multiline="true" spellCheck />}
          placeholder={
            <div className="ccomposer-ph" aria-hidden="true">
              {placeholder}
            </div>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
        <Typeahead instanceKey="comment" menuOpen={menuOpen} />
      </div>
      {offers.map(m => (
        <label className="assignment-offer" key={m.id}>
          <input type="checkbox" checked={choice === m.id} onChange={e => setChoice(e.target.checked ? m.id : undefined)} />
          <span>Assign to {m.name}{m.isAgent ? ' (agent, no run)' : ''}</span>
        </label>
      ))}
      <div className="ccomposer-actions">
        <div className="ccomposer-tools" role="group" aria-label="Insert">
          {TOOLS.map((t) => (
            // a press that doesn't take the keyboard from the comment being written
            <button key={t.type} type="button" className="icon-btn" title={`${t.label} (type ${t.type})`} aria-label={t.label} onMouseDown={(e) => e.preventDefault()} onClick={() => open(t.type)}>
              <i aria-hidden="true" className={'ti ' + t.icon} />
            </button>
          ))}
        </div>
        {onCancel && (
          <button className="btn small ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="btn small primary" disabled={empty} title="Enter sends; Shift+Enter starts a new line" onClick={send}>
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
