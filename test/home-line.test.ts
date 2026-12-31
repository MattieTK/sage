import { expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { keepFirstLine } from '../shared/capture';
import { todayIso } from '../shared/dates';
import { seedWorkspace } from '../shared/seed';
import { Store } from '../shared/store';
import type { Member } from '../shared/types';
import { Workspace } from '../shared/workspace';
import { readLine, toggle } from '../src/home/line';
import { isExample } from '../src/ui/dayPlan';

const thursday = new Date(2026, 11, 31, 9);
const read = (s: string) => readLine(s, thursday);
const example = '[] Book the studio @friday for the [[Workshop]] #planning';

it('reads a line the way Sage stores it', () => {
  expect(read(example)).toMatchObject({ task: true, date: '2027-01-01', page: 'Workshop', tag: 'planning',
    markdown: '- [ ] Book the studio @2027-01-01 for the [[Workshop]] #planning' });
  expect(read('- [ ] Call home @next tuesday at noon').date).toBe('2027-01-05');
  expect(read('Ring @tomorrow 15:30').markdown).toBe('- Ring @2027-01-01T15:30');
  expect(read('Lunch with @maya').markdown).toBe('- Lunch with @maya');
  expect(read('  ').markdown).toBe('');
  expect(read('[] ').markdown).toBe('');
});

it('adds each part to a line and takes it out again', () => {
  const at = (s: string, ...parts: Parameters<typeof toggle>[1][]) => parts.reduce((line, part) => toggle(line, part, thursday), s);
  expect(at('Book the studio', 'task', 'date', 'page', 'tag')).toBe(example);
  expect(at(example, 'task', 'date', 'page', 'tag')).toBe('Book the studio for the Workshop');
  // a name that's already there is linked where it stands
  expect(at('Plan the workshop', 'page')).toBe('Plan the [[Workshop]]');
  expect(at('Call @next tuesday about lunch with @maya', 'date')).toBe('Call about lunch with @maya');
  expect(at('Paint the fence @2027-04-02 #home', 'date')).toBe('Paint the fence #home');
});

it('keeps the line at the top of a new journal, with the page it links to', () => {
  const members: Member[] = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' }];
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  seedWorkspace(ws, 'tutorial');
  keepFirstLine(ws, read(example).markdown);
  const [first, second] = store.childrenOf(ws.journal(todayIso(), 'u1').id, null);
  expect(first).toMatchObject({ type: 'task', text: 'Book the studio @2027-01-01 for the [[Workshop]] #planning' });
  expect(first.seed ?? null).toBeNull();
  expect(second.text).toContain('Welcome to Sage');
  expect(store.pageByTitle('Workshop')).toBeTruthy();
  keepFirstLine(ws, '- Again for the [[Workshop]]');
  expect(store.livePages().filter(p => p.title === 'Workshop')).toHaveLength(1);
});

it('leaves the tutorial’s sample tasks out of the day until someone edits one', () => {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => []);
  seedWorkspace(ws, 'tutorial');
  const late = ws.query('@todo @overdue').blocks;
  expect(late).toHaveLength(1);
  expect(isExample(late[0])).toBe(true);
  store.block(late[0].id)!.updatedAt++;
  expect(isExample(store.block(late[0].id)!)).toBe(false);
  expect(isExample(ws.createBlock({ pageId: ws.journal(todayIso(), 'u1').id }, { type: 'task', text: 'Mine' }))).toBe(false);
});
