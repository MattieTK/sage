import { expect, it } from 'vitest';
import type { Block, TaskStatus } from '../shared/types';
import { checklist } from '../src/ui/views/taskProgress';

const task = (depth: number, status: TaskStatus = 'todo') => ({ depth, block: { type: 'task', status } as Block });
const note = (depth: number) => ({ depth, block: { type: 'text' } as Block });

it('lets a board count the parent, the children or both without changing any status', () => {
  const lines = [task(0, 'done'), task(1), task(1)];
  expect(checklist(lines)).toMatchObject({ done: 1, total: 3 });
  expect(checklist(lines, 'top')).toMatchObject({ done: 1, total: 1, tasks: [{ subtasks: { done: 0, total: 2 } }] });
  expect(checklist(lines, 'leaves')).toMatchObject({ done: 0, total: 2 });
  expect(lines.map(({ block }) => block.status)).toEqual(['done', 'todo', 'todo']);
});

it('uses task ancestry, not absolute depth, across headings and intervening notes', () => {
  const lines = [note(0), note(1), task(2, 'done'), note(3), task(4, 'waiting'), note(1), task(2), task(0, 'important')];
  const { tasks, done, total } = checklist(lines, 'top');
  expect(tasks.map((t) => t.block)).toEqual([lines[2].block, lines[6].block, lines[7].block]);
  expect(tasks[0].children[0].block).toBe(lines[4].block);
  expect({ done, total }).toEqual({ done: 1, total: 3 });
});

it('counts standalone tasks and only the ends of nested branches in the subtasks mode', () => {
  const lines = [task(0), task(1), task(2, 'done'), task(2, 'done'), task(1, 'done'), task(0)];
  const { tasks, done, total } = checklist(lines, 'leaves');
  expect({ done, total }).toEqual({ done: 3, total: 4 });
  expect(tasks[0].subtasks).toEqual({ done: 3, total: 3 });
  expect(tasks[0].children[0].subtasks).toEqual({ done: 2, total: 2 });
  expect(checklist(lines, 'all')).toMatchObject({ done: 3, total: 6 });
  expect(checklist(lines, 'top')).toMatchObject({ done: 0, total: 2 });
});

it('ignores canceled tasks while keeping their active descendants', () => {
  const lines = [task(0, 'canceled'), task(1, 'done'), task(2, 'canceled'), task(3, 'important')];
  expect(checklist(lines, 'top')).toMatchObject({ done: 1, total: 1 });
  expect(checklist(lines, 'leaves')).toMatchObject({ done: 0, total: 1 });
  expect(checklist(lines)).toMatchObject({ done: 1, total: 2 });
  expect(checklist([note(0), task(1, 'canceled')])).toEqual({ done: 0, total: 0, tasks: [] });
});
