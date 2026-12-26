import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Collection, Member, Page } from '../shared/types';
import { filterPages } from '../shared/query';
import { iso, addDays, today } from '../shared/dates';
import { compileRule, compileRules, parseRules, ruleOps, ruleProps, ruleWords, rulesUsable, type FilterRule, type RuleOp } from '../shared/filterRules';

const members: Member[] = [
  { id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' },
  { id: 'u2', name: 'Grace Hopper', handle: 'grace', role: 'member' },
];

const day = (n: number) => iso(addDays(today(), n));

/** a small ticket tracker with one property of every type, and five tickets that differ on each */
function tracker(name = 'Tickets') {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  const people = ws.createCollection({ name: 'People' });
  for (const title of ['Ann', 'Annabel', 'Marcus Chen']) ws.createPage({ collectionId: people.id, title });
  const person = (title: string) => store.pageByTitle(title)!.id;
  const c = ws.createCollection({
    name,
    fields: [
      { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'open', label: 'Open' }, { id: 'prog', label: 'In progress' }, { id: 'closed', label: 'Closed' }, { id: 'wont', label: 'Won’t fix' }] },
      { id: 'areas', label: 'Areas', type: 'choice', many: true, choices: [{ id: 'ui', label: 'UI' }, { id: 'api', label: 'API' }] },
      { id: 'owner', label: 'Owner', type: 'user' },
      { id: 'assignee', label: 'Assignee', type: 'record', filterCollection: people.id },
      { id: 'customer', label: 'Customer', type: 'text' },
      { id: 'link', label: 'Link', type: 'url' },
      { id: 'due', label: 'Due date', type: 'datetime' },
      { id: 'estimate', label: 'Estimate', type: 'number' },
      { id: 'labels', label: 'Labels', type: 'tag', many: true },
      { id: 'escalated', label: 'Escalated', type: 'checkbox' },
      { id: 'score', label: 'Score', type: 'formula', formula: '1' },
    ],
  });
  const add = (title: string, props: Record<string, unknown>) => {
    const p = ws.createPage({ collectionId: c.id, title });
    for (const [k, v] of Object.entries(props)) ws.setProp(p.id, k, v);
  };
  add('T1 Login fails', { status: 'open', areas: ['ui'], owner: 'u1', assignee: person('Ann'), customer: 'Acme Corp', link: 'https://acme.test', due: day(-3), estimate: 3, labels: ['security', 'auth'], escalated: true });
  add('T2 Export is slow', { status: 'prog', areas: ['ui', 'api'], owner: 'u2', assignee: person('Annabel'), customer: 'Brightline', due: day(0), estimate: 8, labels: ['perf'], escalated: false });
  add('T3 Typo in footer', { status: 'closed', areas: ['api'], assignee: person('Marcus Chen'), customer: 'acme labs', due: day(10), estimate: 0.5, labels: ['security'] });
  add('T4 Dark mode', { status: 'wont' });
  add('T5 "Quoted" (odd) title', { status: 'open', owner: 'u1', estimate: -2, due: day(40) });
  const coll = () => store.collection(c.id)!;
  const run = (query: string) => {
    const r = filterPages(query, store.pagesIn(c.id), { store, members, me: 'u1' });
    if (r.error) throw new Error(`${query} → ${r.error}`);
    return r.pages.map((p: Page) => p.title.slice(0, 2)).sort();
  };
  return { store, ws, c: coll, run };
}

/** compile a rule, check it parses back to itself, and return the tickets it lets through */
function roundTrip(t: ReturnType<typeof tracker>, rule: FilterRule) {
  const query = compileRule(rule, t.c());
  expect(query, JSON.stringify(rule)).not.toBeNull();
  expect(parseRules(query!, t.c()), query!).toEqual([rule]);
  return t.run(query!);
}

describe('filter rules', () => {
  it('every condition of every property type compiles, parses back and filters', () => {
    const t = tracker();
    // The ticket due in 40 days can fall in the month after next.
    const now = today();
    const afterNextMonth = new Date(now.getFullYear(), now.getMonth() + 2, 1);
    const cases: [prop: string, op: RuleOp, value: string | undefined, query: string, matches: string[]][] = [
      // choice
      ['status', 'is', 'Closed', '@Tickets.Status="Closed"', ['T3']],
      ['status', 'isNot', 'Closed', '@Tickets.Status!="Closed"', ['T1', 'T2', 'T4', 'T5']],
      ['status', 'is', 'In progress', '@Tickets.Status="In progress"', ['T2']],
      ['status', 'is', 'Won’t fix', '@Tickets.Status="Won’t fix"', ['T4']],
      ['areas', 'is', 'UI', '@Tickets.Areas="UI"', ['T1', 'T2']],
      ['areas', 'isNot', 'UI', '@Tickets.Areas!="UI"', ['T3', 'T4', 'T5']],
      ['areas', 'empty', undefined, '@Tickets.Areas=""', ['T4', 'T5']],
      ['areas', 'notEmpty', undefined, '@Tickets.Areas!=""', ['T1', 'T2', 'T3']],
      // people
      ['owner', 'is', 'grace', '@Tickets.Owner=grace', ['T2']],
      ['owner', 'is', '@me', '@Tickets.Owner=@me', ['T1', 'T5']],
      ['owner', 'isNot', '@me', '@Tickets.Owner!=@me', ['T2', 'T3', 'T4']],
      ['owner', 'empty', undefined, '@Tickets.Owner=""', ['T3', 'T4']],
      ['owner', 'notEmpty', undefined, '@Tickets.Owner!=""', ['T1', 'T2', 'T5']],
      // page links: "is" is the whole title, "contains" a part of it
      ['assignee', 'is', 'Ann', '@Tickets.Assignee==="Ann"', ['T1']],
      ['assignee', 'isNot', 'Ann', '@Tickets.Assignee!=="Ann"', ['T2', 'T3', 'T4', 'T5']],
      ['assignee', 'contains', 'Ann', '@Tickets.Assignee="Ann"', ['T1', 'T2']],
      ['assignee', 'notContains', 'Ann', '@Tickets.Assignee!="Ann"', ['T3', 'T4', 'T5']],
      ['assignee', 'is', 'Marcus Chen', '@Tickets.Assignee==="Marcus Chen"', ['T3']],
      ['assignee', 'empty', undefined, '@Tickets.Assignee=""', ['T4', 'T5']],
      ['assignee', 'notEmpty', undefined, '@Tickets.Assignee!=""', ['T1', 'T2', 'T3']],
      // text and url
      ['customer', 'contains', 'acme', '@Tickets.Customer="acme"', ['T1', 'T3']],
      ['customer', 'notContains', 'acme', '@Tickets.Customer!="acme"', ['T2', 'T4', 'T5']],
      ['customer', 'is', 'Acme Corp', '@Tickets.Customer==="Acme Corp"', ['T1']],
      ['customer', 'isNot', 'Acme Corp', '@Tickets.Customer!=="Acme Corp"', ['T2', 'T3', 'T4', 'T5']],
      ['customer', 'empty', undefined, '@Tickets.Customer=""', ['T4', 'T5']],
      ['customer', 'notEmpty', undefined, '@Tickets.Customer!=""', ['T1', 'T2', 'T3']],
      ['link', 'contains', 'acme.test', '@Tickets.Link="acme.test"', ['T1']],
      ['link', 'notEmpty', undefined, '@Tickets.Link!=""', ['T1']],
      // title
      ['title', 'contains', 'slow', '@Tickets.Title="slow"', ['T2']],
      ['title', 'notContains', 'e', '@Tickets.Title!="e"', ['T1']],
      ['title', 'is', 'T4 Dark mode', '@Tickets.Title==="T4 Dark mode"', ['T4']],
      ['title', 'isNot', 'T4 Dark mode', '@Tickets.Title!=="T4 Dark mode"', ['T1', 'T2', 'T3', 'T5']],
      ['title', 'contains', '"Quoted" (odd)', '@Tickets.Title="\\"Quoted\\" (odd)"', ['T5']],
      // numbers
      ['estimate', 'is', '3', '@Tickets.Estimate=3', ['T1']],
      ['estimate', 'isNot', '3', '@Tickets.Estimate!=3', ['T2', 'T3', 'T4', 'T5']],
      ['estimate', 'gt', '3', '@Tickets.Estimate>3', ['T2']],
      ['estimate', 'lt', '3', '@Tickets.Estimate<3', ['T3', 'T5']],
      ['estimate', 'gte', '3', '@Tickets.Estimate>=3', ['T1', 'T2']],
      ['estimate', 'lte', '0.5', '@Tickets.Estimate<=0.5', ['T3', 'T5']],
      ['estimate', 'is', '-2', '@Tickets.Estimate=-2', ['T5']],
      ['estimate', 'empty', undefined, '@Tickets.Estimate=""', ['T4']],
      ['estimate', 'notEmpty', undefined, '@Tickets.Estimate!=""', ['T1', 'T2', 'T3', 'T5']],
      // dates: a named day or period, or a picked day
      ['due', 'is', 'today', '@Tickets."Due date"=today', ['T2']],
      ['due', 'isNot', 'today', '@Tickets."Due date"!=today', ['T1', 'T3', 'T4', 'T5']],
      ['due', 'lt', 'today', '@Tickets."Due date"<today', ['T1']],
      ['due', 'gt', 'today', '@Tickets."Due date">today', ['T3', 'T5']],
      ['due', 'lte', 'today', '@Tickets."Due date"<=today', ['T1', 'T2']],
      ['due', 'gte', 'today', '@Tickets."Due date">=today', ['T2', 'T3', 'T5']],
      ['due', 'is', day(10), `@Tickets."Due date"=${day(10)}`, ['T3']],
      ['due', 'lt', day(10), `@Tickets."Due date"<${day(10)}`, ['T1', 'T2']],
      ['due', 'gt', 'next month', '@Tickets."Due date">"next month"', addDays(now, 40) >= afterNextMonth ? ['T5'] : []],
      ['due', 'empty', undefined, '@Tickets."Due date"=""', ['T4']],
      ['due', 'notEmpty', undefined, '@Tickets."Due date"!=""', ['T1', 'T2', 'T3', 'T5']],
      ['created', 'is', 'today', '@Tickets.Created=today', ['T1', 'T2', 'T3', 'T4', 'T5']],
      ['created', 'lt', 'today', '@Tickets.Created<today', []],
      ['modified', 'gte', 'yesterday', '@Tickets.Modified>=yesterday', ['T1', 'T2', 'T3', 'T4', 'T5']],
      ['modified', 'isNot', 'this month', '@Tickets.Modified!="this month"', []],
      // tags
      ['labels', 'is', 'security', '@Tickets.Labels="security"', ['T1', 'T3']],
      ['labels', 'isNot', 'security', '@Tickets.Labels!="security"', ['T2', 'T4', 'T5']],
      ['labels', 'empty', undefined, '@Tickets.Labels=""', ['T4', 'T5']],
      ['labels', 'notEmpty', undefined, '@Tickets.Labels!=""', ['T1', 'T2', 'T3']],
      // checkboxes: unticked and never ticked are the same thing
      ['escalated', 'checked', undefined, '@Tickets.Escalated=true', ['T1']],
      ['escalated', 'unchecked', undefined, '@Tickets.Escalated=false', ['T2', 'T3', 'T4', 'T5']],
    ];
    const covered = new Set<string>();
    for (const [prop, op, value, query, matches] of cases) {
      const rule: FilterRule = value === undefined ? { prop, op } : { prop, op, value };
      expect(compileRule(rule, t.c()), `${prop} ${op} ${value}`).toBe(query);
      expect(roundTrip(t, rule), query).toEqual(matches);
      covered.add(`${ruleProps(t.c()).find((p) => p.id === prop)!.kind}:${op}`);
    }
    // nothing a menu offers is left untested
    for (const p of ruleProps(t.c())) for (const op of ruleOps(p)) expect(covered.has(`${p.kind}:${op}`), `${p.kind}:${op}`).toBe(true);
  });

  it('due dates in "this week" and "next week" follow the calendar', () => {
    const t = tracker();
    const inWeek = (q: string) => t.run(q);
    const monday = addDays(today(), -((today().getDay() + 6) % 7));
    const thisWeek = [-3, 0, 10, 40].map((n, i) => [['T1', 'T2', 'T3', 'T5'][i], addDays(today(), n)] as const).filter(([, d]) => d >= monday && d <= addDays(monday, 6)).map(([id]) => id);
    expect(roundTrip(t, { prop: 'due', op: 'is', value: 'this week' })).toEqual(thisWeek);
    expect(compileRule({ prop: 'due', op: 'lt', value: 'next week' }, t.c())).toBe('@Tickets."Due date"<"next week"');
    expect(inWeek('@Tickets."Due date"<"next week"')).toEqual(['T1', 'T2', 'T3', 'T5'].filter((id) => ({ T1: -3, T2: 0, T3: 10, T5: 40 })[id]! < 7 - ((today().getDay() + 6) % 7)));
  });

  it('rules are ANDed, in order, and an unfinished rule is left out', () => {
    const t = tracker();
    const rules: FilterRule[] = [
      { prop: 'status', op: 'isNot', value: 'Closed' },
      { prop: 'estimate', op: 'gt', value: '' }, // no number typed yet
      { prop: 'labels', op: 'is', value: 'security' },
      { prop: 'status', op: 'is' }, // no option picked yet
      { prop: 'status', op: 'is', value: 'Nonexistent' },
      { prop: 'estimate', op: 'lt', value: 'abc' },
      { prop: 'due', op: 'lt', value: 'soonish' },
      { prop: 'gone', op: 'is', value: 'x' }, // a property that was deleted
      { prop: 'title', op: 'empty' }, // a title has no "is empty"
      { prop: 'score', op: 'is', value: '1' }, // formulas can't be queried
    ];
    const q = compileRules(rules, t.c());
    expect(q).toBe('@Tickets.Status!="Closed" && @Tickets.Labels="security"');
    expect(parseRules(q, t.c())).toEqual([rules[0], rules[2]]);
    expect(t.run(q)).toEqual(['T1']);
    expect(compileRules([], t.c())).toBe('');
    expect(parseRules('', t.c())).toEqual([]);
    expect(parseRules(undefined, t.c())).toEqual([]);
    expect(parseRules('   ', t.c())).toEqual([]);
  });

  it('reads hand-written queries however they are spaced, bracketed or spelled', () => {
    const t = tracker();
    const c = t.c();
    const same = (q: string, rules: FilterRule[]) => {
      expect(parseRules(q, c), q).toEqual(rules);
      // the rules mean what the hand-written query meant
      expect(t.run(compileRules(rules, c)), q).toEqual(t.run(q));
    };
    same('@Tickets.Status != "Closed" and @Tickets."Due date" < today', [{ prop: 'status', op: 'isNot', value: 'Closed' }, { prop: 'due', op: 'lt', value: 'today' }]);
    same('@tickets.status=closed @Tickets.Estimate >= 0.5', [{ prop: 'status', op: 'is', value: 'Closed' }, { prop: 'estimate', op: 'gte', value: '0.5' }]);
    same('(@Tickets.Status="In progress" && (@Tickets.Labels=#perf))', [{ prop: 'status', op: 'is', value: 'In progress' }, { prop: 'labels', op: 'is', value: 'perf' }]);
    same('@Tickets.Status:Open', [{ prop: 'status', op: 'is', value: 'Open' }]);
    same('@Tickets.Status=="Open"', [{ prop: 'status', op: 'is', value: 'Open' }]);
    same('@Tickets.Status==="Open" @Tickets.Estimate!==3', [{ prop: 'status', op: 'is', value: 'Open' }, { prop: 'estimate', op: 'isNot', value: '3' }]);
    same('@Tickets.Owner="Grace Hopper"', [{ prop: 'owner', op: 'is', value: 'Grace Hopper' }]);
    same('@Tickets.due=@today', [{ prop: 'due', op: 'is', value: 'today' }]);
    same('@Tickets."Due date">=thisweek', [{ prop: 'due', op: 'gte', value: 'thisweek' }]);
    same('@Tickets.Assignee', [{ prop: 'assignee', op: 'notEmpty' }]);
    same('@Tickets.Assignee=', [{ prop: 'assignee', op: 'empty' }]);
    same('@Tickets.Escalated=yes', [{ prop: 'escalated', op: 'checked' }]);
    same('@Tickets.Escalated!=true', [{ prop: 'escalated', op: 'unchecked' }]);
    same('@Tickets.Escalated!=no', [{ prop: 'escalated', op: 'checked' }]);
    same('@Tickets.title=dark', [{ prop: 'title', op: 'contains', value: 'dark' }]);
    // by property id
    same('@Tickets.estimate<1', [{ prop: 'estimate', op: 'lt', value: '1' }]);
  });

  it('leaves alone every query that is more than an AND of property conditions', () => {
    const t = tracker();
    const c = t.c();
    for (const q of [
      '@Tickets.Status="Open" || @Tickets.Status="Closed"',
      '@Tickets.Status="Open" or @Tickets.Escalated=true',
      '!@Tickets.Status="Closed"',
      'not @Tickets.Status="Closed"',
      '@Tickets.Status="Open" && (@Tickets.Escalated=true || @Tickets.Estimate>3)',
      'login',
      '"login fails"',
      '@Tickets.Status="Open" login',
      '#security',
      '@todo',
      '@Tickets',
      '@Tickets @Tickets.Status="Open"',
      '@People.Title="Ann"', // another collection's property
      '@Tickets.Nope="x"', // no such property
      '@Tickets.Score=1', // a formula
      '@Tickets.Status="Nonexistent"', // not an option: the query box shows the error
      '@Tickets.Status<"Open"',
      '@Tickets.Customer<"b"', // text ordering has no rule
      '@Tickets.Estimate=abc',
      '@Tickets."Due date"<soonish',
      '@Tickets.Escalated=""', // "never set" is not "unticked"
      '@Tickets.Escalated',
      '@Tickets.Title=""',
      '@Tickets.Title',
      '@Tickets.Created=""',
      '@Tickets.Estimate<""',
      '@created_at >= "last week"',
      '@due <= today',
      '@linkto="Ann"',
      '@me',
      '(',
    ]) {
      expect(parseRules(q, c), q).toBeNull();
    }
  });

  it('quotes names and values so they read back whole', () => {
    const t = tracker('Q3 “plans” v1.2 (draft) a="b" \\ c');
    const c0 = t.c();
    t.ws.addField(c0.id, { id: 'f_dots', label: 'Est. cost (USD)', type: 'number' });
    t.ws.addField(c0.id, { id: 'f_quote', label: 'The "big" one', type: 'text' });
    t.ws.addField(c0.id, { id: 'f_ops', label: 'A<=B!=C:D', type: 'choice', choices: [{ id: 'x', label: 'Say "hi" (now)' }, { id: 'y', label: 'back\\slash' }] });
    const p = t.store.pagesIn(c0.id).find((x) => x.title.startsWith('T1'))!;
    t.ws.setProp(p.id, 'f_dots', 12.5);
    t.ws.setProp(p.id, 'f_quote', 'He said "no" (twice) \\ once');
    t.ws.setProp(p.id, 'f_ops', 'x');
    const name = '@"Q3 “plans” v1.2 (draft) a=\\"b\\" \\\\ c"';
    const cases: [FilterRule, string, string[]][] = [
      [{ prop: 'f_dots', op: 'gte', value: '12.5' }, name + '."Est. cost (USD)">=12.5', ['T1']],
      [{ prop: 'f_quote', op: 'contains', value: 'said "no" (twice) \\' }, name + '."The \\"big\\" one"="said \\"no\\" (twice) \\\\"', ['T1']],
      [{ prop: 'f_ops', op: 'is', value: 'Say "hi" (now)' }, name + '."A<=B!=C:D"="Say \\"hi\\" (now)"', ['T1']],
      [{ prop: 'due', op: 'notEmpty' }, name + '."Due date"!=""', ['T1', 'T2', 'T3', 'T5']],
      [{ prop: 'status', op: 'is', value: 'Open' }, name + '.Status="Open"', ['T1', 'T5']],
    ];
    for (const [rule, query, matches] of cases) {
      expect(compileRule(rule, t.c())).toBe(query);
      expect(roundTrip(t, rule), query).toEqual(matches);
    }
    expect(roundTrip(t, { prop: 'f_ops', op: 'isNot', value: 'back\\slash' })).toHaveLength(5);
    // all of them at once
    const all = cases.map(([r]) => r);
    expect(parseRules(compileRules(all, t.c()), t.c())).toEqual(all);
    expect(t.run(compileRules(all, t.c()))).toEqual(['T1']);
  });

  it('names a property by its id when its label can’t be used', () => {
    const t = tracker();
    const id = t.c().id;
    t.ws.addField(id, { id: 'f_title', label: 'Title', type: 'text' }); // the query keeps "Title" for the page's own
    t.ws.addField(id, { id: 'f_status2', label: 'status', type: 'text' }); // a second "Status"
    t.ws.addField(id, { id: 'f_blank', label: '', type: 'text' });
    const p = t.store.pagesIn(id).find((x) => x.title.startsWith('T2'))!;
    t.ws.setProp(p.id, 'f_title', 'Subtitle');
    t.ws.setProp(p.id, 'f_status2', 'stuck');
    t.ws.setProp(p.id, 'f_blank', 'x');
    expect(compileRule({ prop: 'f_title', op: 'contains', value: 'sub' }, t.c())).toBe('@Tickets.f_title="sub"');
    expect(compileRule({ prop: 'f_status2', op: 'is', value: 'stuck' }, t.c())).toBe('@Tickets.f_status2==="stuck"');
    expect(roundTrip(t, { prop: 'f_title', op: 'contains', value: 'sub' })).toEqual(['T2']);
    expect(roundTrip(t, { prop: 'f_status2', op: 'is', value: 'stuck' })).toEqual(['T2']);
    expect(roundTrip(t, { prop: 'f_blank', op: 'notEmpty' })).toEqual(['T2']);
    // the first "Status" still goes by its label, and "Title" is still the page's title
    expect(roundTrip(t, { prop: 'status', op: 'is', value: 'In progress' })).toEqual(['T2']);
    expect(roundTrip(t, { prop: 'title', op: 'contains', value: 'export' })).toEqual(['T2']);
    expect(ruleProps(t.c()).map((x) => x.id)).not.toContain('score');
  });

  it('says a rule in words', () => {
    const t = tracker();
    const words = (r: FilterRule) => {
      const w = ruleWords(r, t.c(), members)!;
      return [w.prop, w.cond, w.value].filter(Boolean).join(' ');
    };
    expect(words({ prop: 'status', op: 'isNot', value: 'Closed' })).toBe('Status is not Closed');
    expect(words({ prop: 'due', op: 'lt', value: 'today' })).toBe('Due date before today');
    expect(words({ prop: 'due', op: 'gte', value: 'thisweek' })).toBe('Due date on or after this week');
    expect(words({ prop: 'due', op: 'is', value: '2031-03-09' })).toBe('Due date is Mar 9, 2031');
    expect(words({ prop: 'labels', op: 'is', value: 'security' })).toBe('Labels has #security');
    expect(words({ prop: 'areas', op: 'isNot', value: 'UI' })).toBe('Areas doesn’t have UI');
    expect(words({ prop: 'owner', op: 'is', value: 'grace' })).toBe('Owner is Grace Hopper');
    expect(words({ prop: 'owner', op: 'is', value: '@me' })).toBe('Owner is me');
    expect(words({ prop: 'assignee', op: 'is', value: 'Marcus Chen' })).toBe('Assignee is Marcus Chen');
    expect(words({ prop: 'assignee', op: 'contains', value: 'Ann' })).toBe('Assignee contains “Ann”');
    expect(words({ prop: 'customer', op: 'notContains', value: 'acme' })).toBe('Customer doesn’t contain “acme”');
    expect(words({ prop: 'estimate', op: 'gte', value: '3' })).toBe('Estimate ≥ 3');
    expect(words({ prop: 'escalated', op: 'checked' })).toBe('Escalated is checked');
    expect(words({ prop: 'estimate', op: 'empty' })).toBe('Estimate is empty');
    expect(words({ prop: 'modified', op: 'gt', value: 'last week' })).toBe('Last modified after last week');
    expect(ruleWords({ prop: 'gone', op: 'is', value: 'x' }, t.c())).toBeNull();
  });

  it('keeps the query box for dynamic collections and for a name two collections share', () => {
    const t = tracker();
    const live = () => t.store.liveCollections();
    expect(rulesUsable(t.c(), live())).toBe(true);
    const dyn = t.ws.createCollection({ name: 'Everything', kind: 'dynamic' });
    expect(rulesUsable(dyn as Collection, live())).toBe(false);
    const twin = t.ws.createCollection({ name: 'tickets' });
    // a query can only mean one of them
    expect([rulesUsable(t.c(), live()), rulesUsable(twin, live())].filter(Boolean)).toHaveLength(1);
    const meant = [t.c(), twin].find((x) => rulesUsable(x, live()))!;
    t.ws.createPage({ collectionId: twin.id, title: 'Twin page' });
    const r = filterPages(`@Tickets.Title="T"`, t.store.pagesIn(meant.id), { store: t.store, members, me: 'u1' });
    expect(r.error).toBeUndefined();
    expect(r.pages.length).toBeGreaterThan(0);
  });
});
