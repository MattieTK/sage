import { describe, it, expect } from 'vitest';
import type { Collection, Member } from '../shared/types';
import { suggestFor, matchQuality, isComplete, replaceEnd, tokenAt, EXACT, PREFIX, WORD_PREFIX, INSIDE, SCATTERED, type SuggestSource } from '../src/ui/querySuggest';

const coll = (name: string, fields: Collection['fields'] = []): Collection => ({ id: name.toLowerCase(), name, fields, kind: 'normal' }) as unknown as Collection;

const members: Member[] = [
  { id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' },
  { id: 'u2', name: 'Ingrid Melo', handle: 'ingrid', role: 'member' },
  { id: 'u3', name: 'Marcus Chen', handle: 'marcus', role: 'member' },
  { id: 'u4', name: 'Meg Tickner', handle: 'meg', role: 'member' },
  { id: 'a1', name: 'Mender', handle: 'mender', role: 'member', isAgent: true },
];

const src: SuggestSource = {
  collections: [
    coll('Tickets', [
      { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'o', label: 'Open' }, { id: 'ip', label: 'In progress' }] },
      { id: 'prio', label: 'Priority', type: 'choice', choices: [] },
      { id: 'who', label: 'Assignee', type: 'user' },
      { id: 'proj', label: 'Project', type: 'record' },
      { id: 'opened', label: 'Opened', type: 'datetime' },
      { id: 'sprint', label: 'Sprint', type: 'text' },
    ]),
    coll('Projects', [{ id: 's', label: 'Status', type: 'choice', choices: [] }]),
    coll('People'),
    coll('Tutorial'),
  ],
  members,
  tags: [
    { tag: 'focus', count: 30 },
    { tag: 'customer', count: 12 },
    { tag: 'billing-q4', count: 5 },
    { tag: 'cutover', count: 2 },
    { tag: 'cleanup', count: 1 },
  ],
  pageTitles: () => ['Website launch', 'Brightline pilot', 'Launch review'],
};

const labels = (token: string) => suggestFor(token, src).map((s) => s.label);

describe('match quality', () => {
  it('exact, then prefix (of the text, then of one of its words), then inside, then scattered letters', () => {
    expect(matchQuality('me', 'me')).toBe(EXACT);
    expect(matchQuality('pro', 'Projects')).toBe(PREFIX);
    expect(matchQuality('chen', 'Marcus Chen')).toBe(WORD_PREFIX);
    expect(matchQuality('pro', 'inprogress')).toBe(INSIDE);
    expect(matchQuality('prjcts', 'Projects')).toBe(SCATTERED);
    expect(matchQuality('rjc', 'Projects')).toBe(-1); // scattered letters count only from the start of a word
    expect(matchQuality('zz', 'Projects')).toBe(-1);
  });
});

describe('query suggestions', () => {
  it('@Pro: the collection it starts before the filter it is inside', () => {
    expect(labels('@Pro').slice(0, 3)).toEqual(['@Projects', '@Projects.…', '@inprogress']);
  });

  it('@in: prefixes of every kind together, ahead of matches inside', () => {
    const l = labels('@in');
    expect(l[0]).toBe('@inprogress');
    expect(l).toContain('@ingrid');
    expect(l.indexOf('@ingrid')).toBeLessThan(l.indexOf('@linkto='));
  });

  it('@me: the exact filter first, then people whose name starts with it; never an agent', () => {
    const l = labels('@me');
    expect(l[0]).toBe('@me');
    expect(l.slice(1, 3)).toEqual(['@meg', '@ingrid']); // Meg by her handle, then Ingrid Melo by her surname
    expect(l).not.toContain('@mender');
  });

  it('@Tick: the collection, before a person whose surname merely contains it', () => {
    expect(labels('@Tick')).toEqual(['@Tickets', '@Tickets.…', '@meg']);
  });

  it('#cu: tags that start with it, then tags that contain it', () => {
    expect(labels('#cu')).toEqual(['#customer', '#cutover', '#focus']);
  });

  it('@Tickets.Pr: the properties that start with it, then the ones it is inside', () => {
    expect(labels('@Tickets.Pr')).toEqual(['Priority', 'Project', 'Sprint']);
  });

  it('scattered letters only when nothing matches better', () => {
    expect(labels('@Prjcts')).toEqual(['@Projects', '@Projects.…']);
    expect(labels('@zzz')).toEqual([]);
  });

  it('values: choice options, people and pages by match', () => {
    expect(labels('@Tickets.Status="in')).toEqual(['In progress']);
    expect(labels('@Tickets.Assignee=ch')).toEqual(['Marcus Chen']);
    expect(labels('@Tickets.Assignee=')[0]).toBe('@me');
    expect(labels('@Tickets.Project=launch')).toEqual(['Launch review', 'Website launch']); // starts the title, then starts a word of it
    expect(labels('@Tickets.Sprint=')).toEqual(['is empty']);
    expect(labels('@Tickets.Sprint=4')).toEqual([]);
    expect(labels('@Tickets.Priorty=')).toEqual([]); // no such property: nothing to offer, so the error isn't held back
  });
});

describe('whether the token at the caret is finished', () => {
  const valid = (t: string) => ['@todo', '@Projects', '@me', '@Tickets.Status=Open', '@Tickets.Status="In progress"'].includes(t);
  it('a filter that would run as it stands is finished; a start of one is not', () => {
    expect(isComplete('@todo', valid, src)).toBe(true);
    expect(isComplete('@Projects', valid, src)).toBe(true);
    expect(isComplete('@Tickets.Status="In progress"', valid, src)).toBe(true);
    expect(isComplete('@Pro', valid, src)).toBe(false);
    expect(isComplete('@Projects.', valid, src)).toBe(false);
    expect(isComplete('@Tickets.Status=', valid, src)).toBe(false);
    expect(isComplete('@Tickets.Status="', valid, src)).toBe(false);
    expect(isComplete('budget', valid, src)).toBe(true);
  });
  it('a tag is finished when someone uses it', () => {
    expect(isComplete('#customer', valid, src)).toBe(true);
    expect(isComplete('#cu', valid, src)).toBe(false);
    expect(isComplete('#billing-', valid, src)).toBe(true);
  });
  it('the token runs from the last space before the caret, quotes included', () => {
    expect(tokenAt('@todo @Pro', 10)).toEqual({ token: '@Pro', start: 6 });
    expect(tokenAt('@Projects.Status="In pr', 23)).toEqual({ token: '@Projects.Status="In pr', start: 0 });
  });
});

describe('@sort suggestions', () => {
  it('offers @sort among the filters', () => {
    expect(labels('@so')).toContain('@sort=…');
  });
  it('offers the keys, then the properties there are', () => {
    const l = labels('@sort=');
    expect(l.slice(0, 3)).toEqual(['due', 'created', 'modified']);
    expect(labels('@sort=pri')[0]).toBe('Priority');
    expect(suggestFor('@sort=sta', src)[0].insert).toBe('@sort=Status');
    expect(suggestFor('@sort=-mod', src)[0].insert).toBe('@sort=-modified');
  });
  it('offers the other way round once a key is typed', () => {
    expect(suggestFor('@sort=due', src).map((s) => s.insert)).toEqual(['@sort=due', '@sort=due:desc']);
    expect(suggestFor('@sort=modified', src).map((s) => s.insert)).toEqual(['@sort=modified', '@sort=modified:asc']);
  });
});

describe('replaceEnd', () => {
  const accept = (typed: string, insert: string) => {
    const caret = typed.indexOf('|');
    const v = typed.replace('|', '');
    const { start } = tokenAt(v, caret);
    return v.slice(0, start) + insert + v.slice(replaceEnd(v, start, caret, insert));
  };
  it('replaces the rest of the word for a finished filter', () => {
    expect(accept('@to|do hello', '@todo')).toBe('@todo hello');
    expect(accept('(@to|do) x', '@todo')).toBe('(@todo) x');
  });
  it('keeps what follows the name when the filter goes on', () => {
    expect(accept('@Tick|ets.Status=Open', '@Tickets.')).toBe('@Tickets.Status=Open');
    expect(accept('@Tickets.Sta|tus=Open later', '@Tickets.Status=')).toBe('@Tickets.Status=Open later');
    expect(accept('@"My Pro|jects".Status=Open', '@"My Projects".')).toBe('@"My Projects".Status=Open');
    expect(accept('@Tick| rest', '@Tickets.')).toBe('@Tickets. rest');
  });
});
