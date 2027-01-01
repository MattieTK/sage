import { describe, it, expect } from 'vitest';
import { DEFAULT_PREFS, GROUP_STEP, groupsOf, holdList, moreOptions, readPrefs } from '../src/ui/taskList';

describe('Tasks overview prefs', () => {
  it('fall back to the defaults when nothing or something unreadable is saved', () => {
    expect(readPrefs(null)).toEqual(DEFAULT_PREFS);
    expect(readPrefs('not json')).toEqual(DEFAULT_PREFS);
    expect(readPrefs('[1,2]')).toEqual(DEFAULT_PREFS);
    expect(readPrefs('null')).toEqual(DEFAULT_PREFS);
  });
  it('keep what is valid and replace what is not, field by field', () => {
    const p = readPrefs(JSON.stringify({ tab: 'open', who: 'everyone', group: 'page', refine: '#launch', coll: 'c1', flag: 'important', folded: ['today/due/Overdue', 3] }));
    expect(p).toEqual({ tab: 'open', who: 'any', flag: 'important', coll: 'c1', group: 'page', refine: '#launch', folded: ['today/due/Overdue'] });
    expect(readPrefs(JSON.stringify({ tab: 'later', refine: 5 }))).toMatchObject({ tab: 'today', refine: '' });
  });
});

describe('a held task list', () => {
  const keep = () => true;
  it('takes the ranking as it is when the view opens or changes', () => {
    const a = holdList(null, 'q1', [['a', 'Today'], ['b', 'Overdue']], keep);
    expect(a.order).toEqual(['a', 'b']);
    const b = holdList(a, 'q2', [['b', 'Later'], ['c', 'Today']], keep);
    expect(b.order).toEqual(['b', 'c']);
    expect(b.groupOf.get('b')).toBe('Later');
  });
  it('keeps a ticked task in its place and group until the view changes', () => {
    const a = holdList(null, 'q', [['a', 'Overdue'], ['b', 'Overdue'], ['c', 'Today']], keep);
    // b was ticked: it no longer matches
    const b = holdList(a, 'q', [['a', 'Overdue'], ['c', 'Today']], keep);
    expect(b.order).toEqual(['a', 'b', 'c']);
    expect(b.groupOf.get('b')).toBe('Overdue');
    // a deleted task goes
    const c = holdList(b, 'q', [['a', 'Overdue'], ['c', 'Today']], (id) => id !== 'b');
    expect(c.order).toEqual(['a', 'c']);
  });
  it('keeps a rescheduled task in the group it was in, and its rank', () => {
    const a = holdList(null, 'q', [['a', 'Overdue'], ['b', 'Overdue'], ['c', 'Today']], keep);
    // a moved to tomorrow: a fresh ranking would put it after c, in another group
    const b = holdList(a, 'q', [['b', 'Overdue'], ['c', 'Today'], ['a', 'Tomorrow']], keep);
    expect(b.order).toEqual(['a', 'b', 'c']);
    expect(b.groupOf.get('a')).toBe('Overdue');
  });
  it('puts a task that starts matching first, in the group it belongs in', () => {
    const a = holdList(null, 'q', [['a', 'Overdue'], ['c', 'Today']], keep);
    const b = holdList(a, 'q', [['a', 'Overdue'], ['n', 'Today'], ['c', 'Today']], keep);
    expect(groupsOf(b, ['Today', 'Overdue'])).toEqual([
      ['Today', ['n', 'c']],
      ['Overdue', ['a']],
    ]);
  });
  it('hands back the same list when nothing moved, so nothing re-renders', () => {
    const a = holdList(null, 'q', [['a', 'Overdue'], ['b', 'Today']], keep);
    expect(holdList(a, 'q', [['a', 'Overdue'], ['b', 'Today']], keep)).toBe(a);
  });
});

describe('groups', () => {
  it('follow the given order, then the rest by name', () => {
    const l = holdList(null, 'q', [['a', 'Zed'], ['b', 'Overdue'], ['c', 'Today'], ['d', 'Alpha']], () => true);
    expect(groupsOf(l, ['Today', 'Overdue']).map(([g]) => g)).toEqual(['Today', 'Overdue', 'Alpha', 'Zed']);
    expect(groupsOf(l, null).map(([g]) => g)).toEqual(['Alpha', 'Overdue', 'Today', 'Zed']);
  });
  it('offer the next step and everything while more than a step is left, then just the rest', () => {
    expect(moreOptions(10, 10)).toBeNull();
    expect(moreOptions(GROUP_STEP, 312)).toEqual({ next: GROUP_STEP, all: 312 });
    expect(moreOptions(GROUP_STEP * 2, GROUP_STEP * 3)).toEqual({ next: GROUP_STEP, all: null });
    expect(moreOptions(GROUP_STEP, GROUP_STEP + 3)).toEqual({ next: 3, all: null });
  });
});
