import { describe, it, expect } from 'vitest';
import { matchScore, nameMatch, rankNames, dayCompletions, addPick, pickBoost, pickedFor, parsePicks, TIER, MAX_BOOST, HALF_LIFE, PICKS_KEPT, type Pick } from '../shared/jump';

const kind = (q: string, name: string) => Math.floor(matchScore(q, name) / TIER);
const rank = (q: string, names: string[]) => [...names].sort((a, b) => matchScore(q, b) - matchScore(q, a)).filter((n) => matchScore(q, n) > 0);

describe('matchScore', () => {
  it('ranks the kinds of match in order', () => {
    expect(kind('today', 'Today')).toBe(6);
    expect(kind('today', 'Today I learned')).toBe(5);
    expect(kind('today', 'Notes for today')).toBe(4);
    expect(kind('meet tom', 'Tom / meeting notes')).toBe(3);
    expect(kind('to', 'Histogram')).toBe(2);
    expect(kind('tdtw', 'To do this week')).toBe(1);
  });
  it('ignores case and accents', () => {
    expect(kind('cafe', 'Café plans')).toBe(5);
  });
  it('does not match letters scattered through a name', () => {
    expect(matchScore('toda', 'Sage roadmap')).toBe(0);
    expect(matchScore('today', 'Photo of a daisy')).toBe(0);
  });
  it('puts initials below every name that holds what was typed', () => {
    expect(kind('today', 'Thoughts on databases and you')).toBe(1);
    expect(rank('today', ['Thoughts on databases and you', 'Notes for today', 'Today I learned'])).toEqual(['Today I learned', 'Notes for today', 'Thoughts on databases and you']);
  });
  it('matches runs of letters from word starts', () => {
    expect(matchScore('tomee', 'Tom meeting')).toBeGreaterThan(0);
    expect(matchScore('kesh', 'Keyboard shortcuts')).toBeGreaterThan(0);
  });
  it('prefers the shorter of two names that match the same way', () => {
    expect(rank('to', ['Top of the morning list', 'Top'])).toEqual(['Top', 'Top of the morning list']);
  });
  it('keeps every kind ahead of the next, however long the name', () => {
    const long = 'Today ' + 'x'.repeat(300);
    expect(matchScore('today', long)).toBeGreaterThan(matchScore('today', 'Notes for today'));
  });
  it('matches anything when nothing is typed', () => {
    expect(matchScore('  ', 'Anything')).toBe(1);
  });
});

describe('nameMatch', () => {
  const TICKETS = [
    'TK-0872 Handover report double-charges on retry',
    'TK-1310 Handover report has a broken layout on phones',
    'TK-0412 Changelog fails on Safari',
    'TK-0856 Webhook retries ignores the time zone',
    'Website launch',
    'Noor Bergström',
    'Noor Abara',
    'Greta Bergström',
  ];
  const top = (q: string, n = 5) => rankNames(q, TICKETS, (t) => t, { limit: n }).map((r) => r.name);
  const kindOf = (q: string, name: string) => nameMatch(q, name)?.kind ?? 0;

  it.each([
    // what's typed, the name, the kind of match
    ['noor bergstrom', 'Noor Bergström', 6],
    ['tk-08', 'TK-0872 Handover report', 5],
    ['noor berg', 'Noor Bergström', 5],
    ['bergstrom', 'Noor Bergström', 4],
    ['tk 0872', 'TK-0872 Handover report', 3],
    ['bergström noor', 'Noor Bergström', 3],
    ['double charges', 'TK-0872 Handover report double-charges on retry', 3],
    ['safari changelog', 'TK-0412 Changelog fails on Safari', 3],
    ['bri', 'customer/brightline', 4],
    ['mar', 'Summary', 2],
    ['tdtw', 'To do this week', 1],
    // a word typed that isn't there; scattered letters; a single letter inside a word
    ['handover retry', 'TK-1310 Handover report has a broken layout on phones', 0],
    ['website', 'TK-0856 Webhook retries ignores the time zone', 0],
    ['hndvr', 'Handover report', 0],
    ['a', 'Bob', 0],
  ])('%s in %s is kind %i', (q, name, k) => {
    expect(kindOf(q, name)).toBe(k);
  });

  it('says which parts of the name as written matched', () => {
    expect(nameMatch('bergström noor', 'Noor Bergström')!.spans).toEqual([
      [0, 4],
      [5, 14],
    ]);
    expect(nameMatch('tdtw', 'To do this week')!.spans).toEqual([
      [0, 1],
      [3, 4],
      [6, 7],
      [11, 12],
    ]);
    // across an accent written as its own character, and a run of spaces
    const name = 'A   Bergström';
    const [[s, e]] = nameMatch('bergstrom', name)!.spans;
    expect(name.slice(s, e)).toBe('Bergström');
  });

  it('scores as matchScore does', () => {
    for (const [q, name] of [['today', 'Notes for today'], ['tdtw', 'To do this week'], ['cafe', 'Café plans']]) expect(nameMatch(q, name)!.score).toBe(matchScore(q, name));
  });

  it('ranks for a menu: kind first, then the boost, then the closer match; every word must be there', () => {
    expect(top('tk 0872', 1)).toEqual(['TK-0872 Handover report double-charges on retry']);
    expect(top('bergstrom')).toEqual(['Noor Bergström', 'Greta Bergström']);
    expect(top('Bergström noor')).toEqual(['Noor Bergström']);
    expect(top('handover retry')).toEqual(['TK-0872 Handover report double-charges on retry']);
    expect(top('noor berg')).toEqual(['Noor Bergström']);
    expect(top('website')).toEqual(['Website launch']);
    const boosted = rankNames('bergstrom', TICKETS, (t) => t, { limit: 5, boost: (t) => (t === 'Greta Bergström' ? 30 : 0) }).map((r) => r.name);
    expect(boosted).toEqual(['Greta Bergström', 'Noor Bergström']);
    // the boost never lifts a page past a better kind of match
    expect(rankNames('mar', ['Summary', 'Marcus'], (t) => t, { limit: 5, boost: (t) => (t === 'Summary' ? 30 : 0) }).map((r) => r.name)).toEqual(['Marcus', 'Summary']);
  });

  it('offers runs of letters only when nothing holds what was typed', () => {
    expect(rankNames('tdtw', ['To do this week', 'Tdtw notes'], (t) => t, { limit: 5 }).map((r) => r.name)).toEqual(['Tdtw notes']);
    expect(rankNames('tdtw', ['To do this week'], (t) => t, { limit: 5, loose: false })).toEqual([]);
  });
});

describe('dayCompletions', () => {
  it('offers the days a word is the start of', () => {
    expect(dayCompletions('to').map((d) => d.word)).toEqual(['today', 'tomorrow']);
    expect(dayCompletions('toda').map((d) => d.word)).toEqual(['today']);
    expect(dayCompletions('Yest').map((d) => d.word)).toEqual(['yesterday']);
  });
  it('offers none for a single letter or a word that is not a day', () => {
    expect(dayCompletions('t')).toEqual([]);
    expect(dayCompletions('top')).toEqual([]);
  });
});

describe('picks', () => {
  const now = 1_800_000_000_000;
  it('lifts what was picked for the same thing, more when picked again', () => {
    const once = addPick([], 'today', 'journal:today', now);
    const twice = addPick(once, 'today', 'journal:today', now);
    expect(pickBoost(once, 'today', 'journal:today', now)).toBeGreaterThan(0);
    expect(pickBoost(twice, 'today', 'journal:today', now)).toBeGreaterThan(pickBoost(once, 'today', 'journal:today', now));
    expect(twice).toHaveLength(1);
  });
  it('counts a pick while the start of what was typed is typed, less the shorter it is', () => {
    const picks = addPick([], 'Today', 'journal:today', now);
    expect(pickBoost(picks, 't', 'journal:today', now)).toBeGreaterThan(0);
    expect(pickBoost(picks, 't', 'journal:today', now)).toBeLessThan(pickBoost(picks, 'today', 'journal:today', now));
    expect(pickBoost(picks, 'tomorrow', 'journal:today', now)).toBe(0);
    expect(pickBoost(picks, 'today', 'other', now)).toBe(0);
  });
  it('lifts by one kind of match at most', () => {
    let picks: Pick[] = [];
    for (let i = 0; i < 50; i++) picks = addPick(picks, 't', 'x', now);
    expect(pickBoost(picks, 't', 'x', now)).toBeLessThanOrEqual(MAX_BOOST);
    expect(MAX_BOOST).toBeLessThan(2 * TIER);
  });
  it('fades as picks age', () => {
    const picks = addPick([], 'to', 'x', now);
    expect(pickBoost(picks, 'to', 'x', now + 4 * HALF_LIFE)).toBeLessThan(pickBoost(picks, 'to', 'x', now) / 4);
  });
  it('lists what was picked for what is typed, most lifted first', () => {
    let picks = addPick([], 'top', 'a', now);
    picks = addPick(picks, 'today', 'b', now);
    picks = addPick(picks, 'today', 'b', now);
    expect(pickedFor(picks, 'to', now)).toEqual(['b', 'a']);
    expect(pickedFor(picks, 'tod', now)).toEqual(['b']);
  });
  it('remembers a bounded number and ignores an empty query', () => {
    let picks: Pick[] = [];
    for (let i = 0; i < PICKS_KEPT + 20; i++) picks = addPick(picks, 'q' + i, 'id', now + i);
    expect(picks).toHaveLength(PICKS_KEPT);
    expect(addPick(picks, '  ', 'id', now)).toHaveLength(PICKS_KEPT);
  });
  it('reads back what it stored, and nothing from anything else', () => {
    const picks = addPick([], 'today', 'journal:today', now);
    expect(parsePicks(JSON.stringify(picks))).toEqual(picks);
    expect(parsePicks('not json')).toEqual([]);
    expect(parsePicks('[{"q":1}]')).toEqual([]);
    expect(parsePicks(null)).toEqual([]);
  });
});
