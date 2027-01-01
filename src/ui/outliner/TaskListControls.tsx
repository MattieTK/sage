import type { Block, TaskProgress } from '../../../shared/types';
import type { Store } from '../../../shared/store';
import { app } from '../../client/app';
import { useData } from '../../client/observable';
import { openMenu, type MenuItem } from '../Menu';
import { TaskMeter } from '../TaskMeter';
import { checklist, progressLabels } from '../views/taskProgress';
import { focusBlock } from './commands';

interface Props {
  block: Block;
  store: Store;
  instanceKey: string;
  readOnly: boolean;
}

export function progressMenu({ pageId, id, taskProgress: mode }: Block, store: Store): MenuItem[] {
  const lines = store.flatten(pageId, id);
  return [
    { id: 'count', head: true, label: 'Count towards progress' },
    ...(Object.keys(progressLabels) as TaskProgress[]).map((value) => {
      const preview = checklist(lines, value);
      return {
        id: value, label: progressLabels[value], icon: mode === value ? 'ti-check' : '',
        sub: preview.done + '/' + preview.total,
        run: () => {
          if (store.block(id)?.type === 'heading' && value !== mode) app.ws.updateBlock(id, { taskProgress: value }, 'list progress');
        },
      };
    }),
    { id: 'sep', sep: true },
    { id: 'hide', label: 'Hide progress', icon: 'ti-eye-off', run: () => app.ws.updateBlock(id, { taskProgress: null }, 'hide progress') },
  ];
}

export function TaskListControls({ block, store, instanceKey, readOnly }: Props) {
  const { pageId, id } = block;
  const mode = block.taskProgress!;
  // A folded list still tracks edits from the board, other panels and collaborators.
  const { done, total } = useData(store, () => {
    const { done, total } = checklist(store.flatten(pageId, id), mode);
    return { done, total };
  }, [store, pageId, id, mode]);

  const add = () => {
    const task = app.ws.transact(() => {
      if (block.collapsed) app.ws.updateBlock(id, { collapsed: null });
      return app.ws.createBlock({ pageId, parentId: id }, { type: 'task' });
    }, 'append task');
    focusBlock(instanceKey, task.id, 0);
  };
  const meter = total ? <TaskMeter done={done} total={total} label={progressLabels[mode]} /> : <span>No tasks</span>;
  return (
    <div className="list-controls">
      {readOnly ? meter : (
        <>
          <button className="bare-btn list-progress" aria-label="Task list progress"
            aria-description={progressLabels[mode] + ', ' + done + ' of ' + total + ' done'}
            title={progressLabels[mode] + ' · Change how tasks count'} onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), progressMenu(block, store), { target: e.currentTarget })}>
            {meter}
            <i className="ti ti-chevron-down" aria-hidden="true" />
          </button>
          <button className="icon-btn" title="Add task" aria-label="Add task" onClick={add}><i className="ti ti-plus" aria-hidden="true" /></button>
        </>
      )}
    </div>
  );
}
