// Touch editing bar: what Tab, ⇧Tab, ⌘⇧↑↓, ⌘↵ and the context menu do on a keyboard, for phones and
// tablets. The active panel hosts it in its header on tablets and above the keyboard on phones.
// Keep the editor focused between actions so the keyboard stays open.
import type { MouseEvent, ReactNode } from 'react';
import { app } from '../../client/app';
import { useObservable } from '../../client/observable';
import { useMedia, TOUCH } from '../../client/media';
import { openMenu } from '../Menu';
import { cx } from '../util';
import { activeEditor } from './active';
import { indent, outdent, moveBlock, cycleTask } from './commands';
import { blockMenu } from './Outliner';

export function EditBar() {
  const touch = useMedia(TOUCH);
  const editing = useObservable(app.ui, (u) => !!u.editing);
  const ed = useObservable(activeEditor);
  const readOnly = useObservable(app.readOnly);
  if (!touch || !editing || !ed || readOnly) return null;

  const btn = (label: string, icon: ReactNode, run: (event: MouseEvent<HTMLButtonElement>) => void, cls?: string) => (
    <button
      type="button"
      className={cx('edit-bar-btn', cls)}
      aria-label={label}
      title={label}
      // Cancel the focus transfer, but let WebKit turn a touch into a click.
      // Preventing pointerdown can suppress that click entirely.
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {icon}
    </button>
  );
  const i = (name: string) => <i aria-hidden="true" className={'ti ' + name} />;
  const t = (s: string) => <span className="edit-bar-glyph">{s}</span>;

  const undo = (
    <>
      {btn('Undo', i('ti-arrow-back-up'), () => app.undo())}
      {btn('Redo', i('ti-arrow-forward-up'), () => app.redo())}
    </>
  );
  const done = btn('Done', i('ti-keyboard-hide'), () => {
    (document.activeElement as HTMLElement | null)?.blur();
    app.stopEditing();
  }, 'done');

  const table = ed.table;
  if (table) {
    const at = () => table.at() ?? { row: 0, col: 0 };
    return (
      <div className="edit-bar" role="toolbar" aria-label="Editing a table">
        <div className="edit-bar-scroll">
          {btn('Edit cell', i('ti-pencil'), () => table.type(at().row, at().col))}
          {btn('Next cell', i('ti-arrow-right-to-arc'), () => {
            const typing = at().typing;
            table.next(1);
            if (typing) table.type(at().row, at().col);
          })}
          {btn('Add a row below', i('ti-row-insert-bottom'), () => table.addRow(at().row + 1))}
          {btn('Add a column to the right', i('ti-column-insert-right'), () => table.addColumn(at().col + 1))}
          {/* before what's scrolled to: comments, sorting and filtering are in it */}
          {btn('More', i('ti-dots'), (e) => openMenu(e.currentTarget.getBoundingClientRect(), table.menu()))}
          <span className="edit-bar-sep" />
          {btn('Link to a page', t('[['), () => ed.type('[['))}
          {btn('Tag', t('#'), () => ed.type('#'))}
          {btn('Date or person', t('@'), () => ed.type('@'))}
          <span className="edit-bar-sep" />
          {undo}
        </div>
        {done}
      </div>
    );
  }

  return (
    <div className="edit-bar" role="toolbar" aria-label="Editing">
      <div className="edit-bar-scroll">
        {btn('Outdent', i('ti-indent-decrease'), () => outdent(ed.key, ed.block(), ed.caret()))}
        {btn('Indent', i('ti-indent-increase'), () => indent(ed.key, ed.block(), ed.caret()))}
        {btn('Move up', i('ti-arrow-bar-up'), () => moveBlock(ed.key, ed.block(), -1, ed.caret()))}
        {btn('Move down', i('ti-arrow-bar-down'), () => moveBlock(ed.key, ed.block(), 1, ed.caret()))}
        <span className="edit-bar-sep" />
        {btn('Task', i('ti-square-check'), () => cycleTask(ed.block()))}
        {btn('Link to a page', t('[['), () => ed.type('[['))}
        {btn('Tag', t('#'), () => ed.type('#'))}
        {btn('Date or person', t('@'), () => ed.type('@'))}
        {btn('Insert', t('/'), () => ed.type('/'))}
        <span className="edit-bar-sep" />
        {undo}
        {btn('More', i('ti-dots'), (e) => {
          openMenu(e.currentTarget.getBoundingClientRect(), blockMenu(ed.block(), ed.key));
        })}
      </div>
      {done}
    </div>
  );
}
