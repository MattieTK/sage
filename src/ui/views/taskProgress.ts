import type { Block, TaskProgress } from '../../../shared/types';

export const progressLabels: Record<TaskProgress, string> = {
  all: 'All tasks',
  top: 'Top-level tasks',
  leaves: 'Tasks without subtasks',
};

export interface TaskNode {
  block: Block;
  children: TaskNode[];
  // The disclosure beside a task reports on the work inside it, excluding the task itself.
  subtasks: { done: number; total: number };
}

// Use outline order, including folded lines. A task belongs to the nearest
// non-canceled task above it in its ancestry. Headings and notes are transparent.
export function checklist(lines: { block: Block; depth: number }[], mode: TaskProgress = 'all') {
  const tasks: TaskNode[] = [];
  const path: { task: TaskNode; depth: number }[] = [];
  const all: TaskNode[] = [];
  for (const { block, depth } of lines) {
    while (path.length && path[path.length - 1].depth >= depth) path.pop();
    if (block.type !== 'task' || block.status === 'canceled') continue;
    const task: TaskNode = { block, children: [], subtasks: { done: 0, total: 0 } };
    (path.at(-1)?.task.children ?? tasks).push(task);
    path.push({ task, depth });
    all.push(task);
  }

  // Count each branch once, from the bottom up. Even when only roots count
  // towards the card, keep unfinished descendants visible on their parent.
  const count = (nodes: TaskNode[], rootsOnly = false) => {
    let done = 0;
    let total = 0;
    for (const node of nodes) {
      if (!rootsOnly) {
        done += node.subtasks.done;
        total += node.subtasks.total;
      }
      if (mode === 'leaves' && node.children.length) continue;
      total++;
      if (node.block.status === 'done') done++;
    }
    return { done, total };
  };
  for (const task of all.reverse()) {
    if (task.children.length) task.subtasks = count(task.children);
  }
  return { tasks, ...count(tasks, mode === 'top') };
}
