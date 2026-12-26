import { describe, it, expect } from 'vitest';
import { addRecent, removeRecent, shownRecent, parseRecent, parseSaved, isSaved, toggleSaved, renameSaved, savedSearchesSetting, RECENT_KEPT, RECENT_SHOWN } from '../shared/searches';

describe('recent searches', () => {
  it('puts the newest first', () => {
    let list: string[] = [];
    for (const q of ['one', 'two', 'three']) list = addRecent(list, q);
    expect(list).toEqual(['three', 'two', 'one']);
  });
  it('moves a repeated query to the top instead of listing it twice', () => {
    const list = addRecent(['three', 'two', 'one'], 'one');
    expect(list).toEqual(['one', 'three', 'two']);
  });
  it('treats the same query with space around it as the same query', () => {
    expect(addRecent(['@todo @me'], '  @todo @me ')).toEqual(['@todo @me']);
  });
  it('ignores an empty query', () => {
    expect(addRecent(['a'], '   ')).toEqual(['a']);
  });
  it('keeps case and inner spacing, which can matter inside a phrase', () => {
    expect(addRecent(['"Brightline  pilot"'], '"brightline pilot"')).toEqual(['"brightline pilot"', '"Brightline  pilot"']);
  });
  it('remembers a bounded number', () => {
    let list: string[] = [];
    for (let i = 0; i < RECENT_KEPT + 10; i++) list = addRecent(list, 'q' + i);
    expect(list).toHaveLength(RECENT_KEPT);
    expect(list[0]).toBe('q' + (RECENT_KEPT + 9));
  });
  it('does not change the list it was given', () => {
    const list = ['a', 'b'];
    addRecent(list, 'b');
    removeRecent(list, 'a');
    expect(list).toEqual(['a', 'b']);
  });
  it('forgets one', () => {
    expect(removeRecent(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });
  it('lists the newest eight that are not saved', () => {
    const recent = Array.from({ length: 12 }, (_, i) => 'q' + i);
    const shown = shownRecent(recent, [{ q: 'q1' }, { q: 'q3', name: 'Third' }]);
    expect(shown).toHaveLength(RECENT_SHOWN);
    expect(shown).toEqual(['q0', 'q2', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9']);
  });
  it('reads what the device stored, and survives anything else', () => {
    expect(parseRecent(JSON.stringify(['a', ' b ', 'a', '', 3, null]))).toEqual(['a', 'b']);
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent('not json')).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
  });
});

describe('saved searches', () => {
  it('are kept per person', () => {
    expect(savedSearchesSetting('u1')).not.toBe(savedSearchesSetting('u2'));
  });
  it('saves a query under its own name, after the ones saved before', () => {
    const list = toggleSaved([{ q: '@todo @me' }], ' @todo @Tickets.Priority=P0 ');
    expect(list).toEqual([{ q: '@todo @me' }, { q: '@todo @Tickets.Priority=P0' }]);
    expect(isSaved(list, '@todo @Tickets.Priority=P0  ')).toBe(true);
  });
  it('un-saves a saved query', () => {
    expect(toggleSaved([{ q: 'a' }, { q: 'b', name: 'Bee' }], 'b')).toEqual([{ q: 'a' }]);
  });
  it('saves nothing for an empty query', () => {
    expect(toggleSaved([{ q: 'a' }], '  ')).toEqual([{ q: 'a' }]);
  });
  it('renames one, and an empty name or the query itself removes the label', () => {
    const list = renameSaved([{ q: 'a' }, { q: 'b' }], 'b', '  P0 tickets ');
    expect(list).toEqual([{ q: 'a' }, { q: 'b', name: 'P0 tickets' }]);
    expect(renameSaved(list, 'b', '  ')).toEqual([{ q: 'a' }, { q: 'b' }]);
    expect(renameSaved(list, 'b', 'b')).toEqual([{ q: 'a' }, { q: 'b' }]);
  });
  it('does not change the list it was given', () => {
    const list = [{ q: 'a' }];
    toggleSaved(list, 'b');
    toggleSaved(list, 'a');
    renameSaved(list, 'a', 'x');
    expect(list).toEqual([{ q: 'a' }]);
  });
  it('reads the setting, whatever is in it', () => {
    expect(parseSaved(undefined)).toEqual([]);
    expect(parseSaved('x')).toEqual([]);
    expect(parseSaved([{ q: ' a ' }, { q: 'a', name: 'dup' }, { q: '' }, null, 'b', { q: 'c', name: ' See ' }, { q: 'd', name: 'd' }, { q: 'e', name: 5 }])).toEqual([
      { q: 'a' },
      { q: 'c', name: 'See' },
      { q: 'd' },
      { q: 'e' },
    ]);
  });
});
