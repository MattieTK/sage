import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Member } from '../shared/types';
import { checkQuery, type QueryProblem } from '../shared/query';
import { closest, slips } from '../shared/closest';

const members: Member[] = [
  { id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' },
  { id: 'u2', name: 'Grace Hopper', handle: 'grace', role: 'member' },
];

function setup() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  ws.createCollection({ name: 'Notes' });
  ws.createCollection({
    name: 'Projects',
    fields: [
      { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'idea', label: 'Idea' }, { id: 'ip', label: 'In progress' }, { id: 'done', label: 'Done' }] },
      { id: 'owner', label: 'Owner', type: 'user' },
      { id: 'due', label: 'Due date', type: 'datetime' },
      { id: 'score', label: 'Score', type: 'formula' },
    ],
  });
  const check = (q: string) => checkQuery(q, { store, members, me: 'u1' });
  /** the query with the offered correction made */
  const fixed = (q: string, p: QueryProblem | null) => (p?.fix ? q.slice(0, p.fix.start) + p.fix.insert + q.slice(p.fix.end) : null);
  return { ws, check, fixed };
}

describe('typing slips', () => {
  it('counts added, dropped, changed and swapped letters', () => {
    expect(slips('projcts', 'projects')).toBe(1);
    expect(slips('porjects', 'projects')).toBe(1);
    expect(slips('prjcts', 'projects')).toBe(2);
    expect(slips('done', 'done')).toBe(0);
  });

  it('finds the word meant, or nothing', () => {
    expect(closest('Projcts', ['Notes', 'Projects', 'People'])).toBe('Projects');
    expect(closest('Pro', ['Notes', 'Projects'])).toBe('Projects'); // the start of one
    expect(closest('stauts', ['Status', 'Owner'])).toBe('Status');
    expect(closest('Projects', ['Projects'])).toBeUndefined(); // already right
    expect(closest('zebra', ['Projects', 'Notes'])).toBeUndefined();
    expect(closest('ab', ['xy', 'abc'])).toBe('abc');
  });
});

describe('query messages', () => {
  it('a valid query has no problem, whatever its size', () => {
    const { check } = setup();
    expect(check('')).toBeNull();
    expect(check('@Projects.Status="In progress" @page')).toBeNull();
    expect(check('@todo and not @important #billing- "release notes"')).toBeNull();
    expect(check('@Projects.Owner=@me @due <= today @modified_at >= "last week"')).toBeNull();
    expect(check('@Projects."Due date" < today')).toBeNull();
    expect(check('@Projects.Status=""')).toBeNull(); // is empty
  });

  it('an unknown collection offers the one meant, as a correction of just that name', () => {
    const { check, fixed } = setup();
    const q = '@todo @Projcts.Status=Done';
    const p = check(q)!;
    expect(p.message).toBe('No collection named "Projcts". Did you mean Projects?');
    expect(fixed(q, p)).toBe('@todo @Projects.Status=Done');
    // nothing close: the collections there are
    expect(check('@Zebra.Status=x')!.message).toBe('No collection named "Zebra". Collections: Projects, Notes.');
  });

  it('an unknown property or option offers the one meant', () => {
    const { check, fixed } = setup();
    let q = '@Projects.Stauts="In progress"';
    expect(check(q)!.message).toBe('Projects has no property "Stauts". Did you mean Status?');
    expect(fixed(q, check(q))).toBe('@Projects.Status="In progress"');
    q = '@Projects."Due dte" < today';
    expect(fixed(q, check(q))).toBe('@Projects."Due date" < today');
    q = '@Projects.Status="In progres" @page';
    expect(check(q)!.message).toBe('Status has no option "In progres". Did you mean In progress?');
    expect(fixed(q, check(q))).toBe('@Projects.Status="In progress" @page');
    expect(check('@Projects.Status=Nope')!.message).toBe('Status has no option "Nope". Options: Idea, In progress, Done.');
    expect(check('@Projects.')!.message).toBe('@Projects. needs a property after the dot. Properties: Status, Owner, Due date, Title, Created, Modified.');
    expect(check('@Projects.Score=1')!.message).toBe("Score is a formula, and a formula can't be filtered on.");
  });

  it('an unknown filter says what it could have been', () => {
    const { check, fixed } = setup();
    let q = '@Projcts @page';
    expect(check(q)!.message).toBe('Unknown filter @Projcts. Did you mean @Projects?');
    expect(fixed(q, check(q))).toBe('@Projects @page');
    q = '@tdoo';
    expect(check(q)!.message).toBe('Unknown filter @tdoo. Did you mean @todo?');
    expect(fixed('@grcae', check('@grcae'))).toBe('@grace');
    expect(check('@blargh')!.message).toBe('Unknown filter @blargh. Type @ to see the filters there are.');
    expect(check('@')!.message).toBe('@ needs a filter after it, such as @todo.');
  });

  it('a date nobody can read is found before the query runs', () => {
    const { check, fixed } = setup();
    expect(check('@due <= tomorow')!.problem).toBe('Can\'t read "tomorow" as a date.');
    expect(fixed('@due <= tomorow', check('@due <= tomorow'))).toBe('@due <= tomorrow');
    expect(check('@Projects."Due date" < someday')!.problem).toBe('Can\'t read "someday" as a date.');
    expect(check('@Projects.Created >= ')!.problem).toBe('@Projects.Created >= needs a date to compare with.');
    expect(check('@due >= $journaldate')).toBeNull(); // a variable is filled in when the query runs
  });

  it('queries that run report the same message', () => {
    const { ws } = setup();
    expect(ws.query('@Projcts.Status=Done').error).toBe('No collection named "Projcts". Did you mean Projects?');
    expect(ws.query('@due <= tomorow').error).toMatch(/^Can't read "tomorow" as a date\. Did you mean tomorrow\?/);
  });
});
