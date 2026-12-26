import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Page, TaskProgress } from '../../../shared/types';
import { app } from '../../client/app';
import { NARROW, useMedia } from '../../client/media';
import { pageTitle } from '../actions';
import { Popover } from '../Menu';
import { keyboardOverlayOpen } from '../util';
import { displayText } from '../outliner/tokens';
import { Chevron, Collapse } from '../Disclosure';
import { checklist, progressLabels, type TaskNode } from './taskProgress';

// Expanding a branch in a peek is local to this preview. It never changes the
// outline's folds or writes to its children, even for a completed parent.
function TaskRow({ task, mode, edit, level = 0 }: { task: TaskNode; mode: TaskProgress; edit: boolean; level?: number }) {
  const [open, setOpen] = useState(mode !== 'top');
  const { block, children, subtasks } = task;
  const name = displayText(block.text) || 'Untitled task';
  const group = mode === 'leaves' && children.length > 0;
  const count = subtasks.done + ' of ' + subtasks.total + ' subtasks done';
  return (
    <>
      <div className="peek-task" style={{ '--level': Math.min(level, 5) } as React.CSSProperties}>
        {!group && (
          <label>
            <input type="checkbox" checked={block.status === 'done'} disabled={!edit} onChange={() => app.ws.toggleTask(block.id)} />
            <span>{name}</span>
          </label>
        )}
        {!!children.length && (
          <button className="bare-btn peek-branch" aria-expanded={open} aria-label={'Subtasks of ' + name}
            aria-description={count} title={count} onClick={() => setOpen(!open)}>
            {group && <strong>{name}</strong>}
            <span className="peek-count">
              <span className="peek-ring" aria-hidden="true" style={{ '--filled': (100 * subtasks.done) / subtasks.total + '%' } as React.CSSProperties} />
              <span>{subtasks.done}/{subtasks.total}<span className="peek-unit"> {subtasks.total === 1 ? 'subtask' : 'subtasks'}</span></span>
            </span>
            <Chevron open={open} />
          </button>
        )}
      </div>
      {!!children.length && (
        <Collapse open={open}>
          <div role="group" aria-label={'Subtasks of ' + name} inert={!open}>
            {children.map((child) => <TaskRow key={child.block.id} task={child} mode={mode} edit={edit} level={level + 1} />)}
          </div>
        </Collapse>
      )}
    </>
  );
}

interface Props {
  mode?: TaskProgress;
  page: Page;
  edit: boolean;
  close: () => void;
  navigate: (key: string) => void;
}

// A dock in the board's own panel, or the usual bottom sheet on a phone. The parent
// subscribes to store changes, so the card and this checklist always update together.
export function BoardPeek({ page, edit, close, navigate, mode = 'all' }: Props) {
  const narrow = useMedia(NARROW);
  const root = useRef<HTMLDivElement>(null);
  const lines = app.store.flatten(page.id);
  const { tasks, done, total } = checklist(lines, mode);
  const notes = tasks.length ? [] : lines.filter(({ block }) => block.text).slice(0, 8);
  const title = pageTitle(page);
  const open = () => app.openPage(page.id, { aside: true });
  useLayoutEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, [page.id, narrow]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (keyboardOverlayOpen()) return;
      const ownPop = root.current?.closest('.popover');
      const otherPop = [...document.querySelectorAll('.popover')].some((p) => p !== ownPop);
      if (otherPop) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  const content = (
    <div className="board-peek" role="region" aria-label={'Peek at ' + title} tabIndex={-1} ref={root}
      onKeyDown={(e) => {
        if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (e.key === 'Escape' || (e.key === ' ' && e.target === e.currentTarget)) close();
        else if (e.key === 'Enter' && e.target === e.currentTarget) open();
        else if (e.key.startsWith('Arrow')) navigate(e.key);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}>
      <div className="peek-head">
        <strong>{title}</strong>
        {!!total && (
          <span role="status" title={progressLabels[mode]}>
            {mode === 'top' ? done + '/' + total + ' top-level' : done === total ? 'All done' : done + ' of ' + total + ' done'}
          </span>
        )}
        <button className="icon-btn" title="Open page" aria-label="Open page" onClick={open}><i aria-hidden="true" className="ti ti-arrow-up-right" /></button>
        <button className="icon-btn" title="Close peek" aria-label="Close peek" onClick={close}><i aria-hidden="true" className="ti ti-x" /></button>
      </div>
      <div className="peek-lines" key={page.id + ':' + mode}>
        {tasks.length ? tasks.map((task) => (
          <TaskRow key={task.block.id} task={task} mode={mode} edit={edit} />
        )) : notes.length ? notes.map(({ block }) => (
          <div key={block.id} className={block.status === 'canceled' ? 'canceled' : undefined}>{displayText(block.text)}</div>
        )) : <span className="muted">No notes yet</span>}
      </div>
    </div>
  );
  return narrow ? <Popover x={0} y={0} onClose={close}>{content}</Popover> : content;
}
