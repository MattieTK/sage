// Filter rules: the part of the query language a person can build by picking from menus.
// A view's filter is always a query string (`view.query`), which agents, MCP and the CLI read and write.
// A rule is one `@Collection.Property <op> value` condition, and a list of rules is their AND. Rules compile
// to a query, and a query that is a plain AND of such conditions parses back into rules. Anything else
// (OR, NOT, words, #tags, @todo…) is not rules: parseRules returns null and the query is left as it is.
import type { Collection, Field, Member } from './types';
import { parseQuery, type QNode } from './query';
import { norm } from './pagesearch';
import { formatDate, parseDate } from './dates';

export type RuleKind = 'text' | 'number' | 'choice' | 'user' | 'record' | 'tag' | 'date' | 'checkbox';

export type RuleOp = 'is' | 'isNot' | 'contains' | 'notContains' | 'lt' | 'gt' | 'lte' | 'gte' | 'empty' | 'notEmpty' | 'checked' | 'unchecked';

export interface FilterRule {
  /** a property's id, or 'title' | 'created' | 'modified' */
  prop: string;
  op: RuleOp;
  /** as the query spells it: an option's label, a person's handle or @me, a page's title, a date ("today",
      "next week", 2026-11-14), text or a number. Conditions such as "is empty" have none. */
  value?: string;
}

/** something a rule can be about: a property of the collection, or the page's title and timestamps */
export interface RuleProp {
  id: string;
  label: string;
  kind: RuleKind;
  /** the name the query uses after `@Collection.` */
  name: string;
  field?: Field;
}

const KINDS: Partial<Record<Field['type'], RuleKind>> = {
  text: 'text',
  url: 'text',
  file: 'text',
  image: 'text',
  number: 'number',
  choice: 'choice',
  user: 'user',
  record: 'record',
  tag: 'tag',
  datetime: 'date',
  checkbox: 'checkbox',
};

/** names the query language keeps for the page itself; a property with one of these labels is named by its id */
const BUILT_IN = ['title', 'created', 'modified'];

/** the property a name in a query means, exactly as the evaluator looks it up */
const fieldNamed = (c: Collection, name: string) => {
  const l = norm(name);
  return c.fields.find((f) => norm(f.label) === l || f.id === name);
};

/** The properties rules can be made for, in menu order. Formulas can't be queried. A property whose label
    another one shadows (two with the same label, or one called "Title") is named by its id instead. */
export function ruleProps(c: Collection): RuleProp[] {
  const out: RuleProp[] = [{ id: 'title', label: 'Title', kind: 'text', name: 'Title' }];
  for (const f of c.fields) {
    const kind = KINDS[f.type];
    const name = [f.label, f.id].find((n) => n && !BUILT_IN.includes(n.toLowerCase()) && fieldNamed(c, n) === f);
    if (kind && name) out.push({ id: f.id, label: f.label, kind, name, field: f });
  }
  out.push({ id: 'created', label: 'Created', kind: 'date', name: 'Created' }, { id: 'modified', label: 'Last modified', kind: 'date', name: 'Modified' });
  return out;
}

const OPS: Record<RuleKind, RuleOp[]> = {
  text: ['contains', 'notContains', 'is', 'isNot', 'empty', 'notEmpty'],
  number: ['is', 'isNot', 'gt', 'lt', 'gte', 'lte', 'empty', 'notEmpty'],
  choice: ['is', 'isNot', 'empty', 'notEmpty'],
  user: ['is', 'isNot', 'empty', 'notEmpty'],
  record: ['is', 'isNot', 'contains', 'notContains', 'empty', 'notEmpty'],
  tag: ['is', 'isNot', 'empty', 'notEmpty'],
  date: ['is', 'isNot', 'lt', 'gt', 'lte', 'gte', 'empty', 'notEmpty'],
  checkbox: ['checked', 'unchecked'],
};

/** the conditions a property offers; the first is the default. A title and timestamps are never empty. */
export function ruleOps(p: RuleProp): RuleOp[] {
  return p.field ? OPS[p.kind] : OPS[p.kind].filter((o) => o !== 'empty' && o !== 'notEmpty');
}

export const needsValue = (op: RuleOp) => op !== 'empty' && op !== 'notEmpty' && op !== 'checked' && op !== 'unchecked';

/** whether the value is typed (a text box) rather than picked from a list */
export const typedValue = (p: RuleProp, op: RuleOp) => p.kind === 'text' || p.kind === 'number' || (p.kind === 'record' && (op === 'contains' || op === 'notContains'));

// the operator each condition compiles to. For page links `=` matches part of a title, so "is" is `===`.
const SYMBOLS: Record<RuleKind, Partial<Record<RuleOp, string>>> = {
  text: { contains: '=', notContains: '!=', is: '===', isNot: '!==' },
  number: { is: '=', isNot: '!=', lt: '<', gt: '>', lte: '<=', gte: '>=' },
  choice: { is: '=', isNot: '!=' },
  user: { is: '=', isNot: '!=' },
  record: { is: '===', isNot: '!==', contains: '=', notContains: '!=' },
  tag: { is: '=', isNot: '!=' },
  date: { is: '=', isNot: '!=', lt: '<', gt: '>', lte: '<=', gte: '>=' },
  checkbox: {},
};

/** where the evaluator treats `===` and `!==` exactly as `=` and `!=`, a hand-written one reads as the same rule */
const LOOSE: RuleKind[] = ['number', 'choice', 'user', 'tag', 'date'];

function opFor(kind: RuleKind, symbol: string): RuleOp | undefined {
  const s = !LOOSE.includes(kind) ? symbol : symbol === '===' ? '=' : symbol === '!==' ? '!=' : symbol;
  return (Object.keys(SYMBOLS[kind]) as RuleOp[]).find((o) => SYMBOLS[kind][o] === s);
}

const TRUE = ['true', 'yes', '1', 'checked'];

const quoted = (s: string) => `"${s.replace(/[\\"]/g, '\\$&')}"`;
/** collection and property names: bare when the tokenizer reads them whole, quoted otherwise */
const nameToken = (s: string) => (/^[^\s()=<>!:".\\]+$/.test(s) ? s : quoted(s));
/** dates, handles and numbers read better bare (today, @me, 3); anything with a space or a quote is quoted */
const bareToken = (s: string) => (/^[^\s()"\\]+$/.test(s) ? s : quoted(s));

/** a date as the evaluator reads it: `@today` and `-monday` are today and last monday */
const dateValue = (s: string) => s.replace(/^@/, '').replace(/^-/, 'last ');

/** The value as the query needs it, or null when the rule isn't finished (no value yet, not a number,
    an option that doesn't exist). An unfinished rule is left out of the query. */
function valueToken(p: RuleProp, rule: FilterRule): string | null {
  const v = rule.value ?? '';
  if (v === '') return null;
  switch (p.kind) {
    case 'number':
      return v.trim() !== '' && Number.isFinite(Number(v)) ? v.trim() : null;
    case 'choice': {
      const ch = p.field?.choices?.find((x) => norm(x.label) === norm(v));
      return ch ? quoted(ch.label) : null;
    }
    case 'date':
      return parseDate(dateValue(v)) ? bareToken(dateValue(v)) : null;
    case 'user':
      return bareToken(v);
    case 'tag':
      return v.replace(/^#/, '') ? quoted(v.replace(/^#/, '')) : null;
    default:
      return quoted(v);
  }
}

/** one rule as a query condition, or null while it is unfinished or its property is gone */
export function compileRule(rule: FilterRule, c: Collection, props = ruleProps(c)): string | null {
  const p = props.find((x) => x.id === rule.prop);
  if (!p || !ruleOps(p).includes(rule.op)) return null;
  const ref = `@${nameToken(c.name)}.${nameToken(p.name)}`;
  switch (rule.op) {
    case 'empty':
      return ref + '=""';
    case 'notEmpty':
      return ref + '!=""';
    case 'checked':
      return ref + '=true';
    case 'unchecked':
      return ref + '=false';
  }
  const symbol = SYMBOLS[p.kind][rule.op];
  const value = valueToken(p, rule);
  return symbol && value !== null ? ref + symbol + value : null;
}

export const ruleComplete = (rule: FilterRule, c: Collection, props = ruleProps(c)) => compileRule(rule, c, props) !== null;

/** the query for a list of rules (all must hold); unfinished rules are left out */
export function compileRules(rules: FilterRule[], c: Collection): string {
  const props = ruleProps(c);
  return rules
    .map((r) => compileRule(r, c, props))
    .filter((s): s is string => s !== null)
    .join(' && ');
}

/** an AND of conditions, however it was bracketed, as a flat list; null when anything else is in it */
function conditions(n: QNode): Extract<QNode, { type: 'filter' }>[] | null {
  if (n.type === 'filter') return [n];
  if (n.type !== 'and') return null;
  const out: Extract<QNode, { type: 'filter' }>[] = [];
  for (const item of n.items) {
    const sub = conditions(item);
    if (!sub) return null;
    out.push(...sub);
  }
  return out;
}

function ruleOf(n: Extract<QNode, { type: 'filter' }>, c: Collection, props: RuleProp[]): FilterRule | null {
  if (n.prop === undefined || norm(n.name) !== norm(c.name)) return null;
  const builtIn = BUILT_IN.includes(n.prop.toLowerCase()) ? n.prop.toLowerCase() : undefined;
  const p = builtIn ? props.find((x) => x.id === builtIn) : props.find((x) => x.field && x.field === fieldNamed(c, n.prop!));
  if (!p) return null;
  const raw = n.value ?? '';
  const emptiness = p.field && p.kind !== 'checkbox';
  // `@Collection.Property` alone means it has a value
  if (!n.op) return emptiness ? { prop: p.id, op: 'notEmpty' } : null;
  if (raw === '') {
    if (!emptiness || !/^!?==?=?$/.test(n.op)) return null;
    return { prop: p.id, op: n.op.startsWith('!') ? 'notEmpty' : 'empty' };
  }
  if (p.kind === 'checkbox') {
    if (!/^!?==?=?$/.test(n.op)) return null;
    return { prop: p.id, op: TRUE.includes(raw.toLowerCase()) !== n.op.startsWith('!') ? 'checked' : 'unchecked' };
  }
  const op = opFor(p.kind, n.op);
  if (!op) return null;
  let value = raw;
  if (p.kind === 'choice') value = p.field?.choices?.find((x) => norm(x.label) === norm(raw))?.label ?? '';
  else if (p.kind === 'date') value = dateValue(raw);
  else if (p.kind === 'tag') value = raw.replace(/^#/, '');
  const rule: FilterRule = { prop: p.id, op, value };
  // a value the evaluator would reject or never match (an unknown option, "soon" as a date, "abc" as a number)
  // stays a query, where its error is shown
  return compileRule(rule, c, props) === null ? null : rule;
}

/** The rules a query stands for: [] for no filter, and null when the query is anything but a plain AND of
    this collection's property conditions. A null result means: show the query, and don't touch it. */
export function parseRules(query: string | undefined, c: Collection): FilterRule[] | null {
  if (!query?.trim()) return [];
  let ast: QNode | null;
  try {
    ast = parseQuery(query);
  } catch {
    return null;
  }
  const nodes = ast && conditions(ast);
  if (!nodes) return null;
  const props = ruleProps(c);
  const rules: FilterRule[] = [];
  for (const n of nodes) {
    const r = ruleOf(n, c, props);
    if (!r) return null;
    rules.push(r);
  }
  return rules;
}

/** Whether rules can filter this collection's views. A dynamic collection lists pages of several collections,
    and a property condition names one of them, so its filter stays a query. A collection whose name another
    one also has can't be named in a query at all. */
export function rulesUsable(c: Collection, live: Collection[]): boolean {
  if (c.kind === 'dynamic') return false;
  const same = live.filter((x) => norm(x.name) === norm(c.name));
  return same[same.length - 1]?.id === c.id;
}

// ---------------- words ----------------

/** dates offered by name; anything else parseDate reads ("in 3 days", "q1") can be typed */
export const DATE_PRESETS = ['today', 'tomorrow', 'yesterday', 'this week', 'next week', 'last week', 'this month', 'next month', 'last month'];

export function dateLabel(value: string): string {
  const key = value.toLowerCase().replace(/\s+/g, '');
  const preset = DATE_PRESETS.find((p) => p.replace(/ /g, '') === key);
  if (preset) return preset;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(value, { relative: false }) : value;
}

/** a condition in words; properties that hold several values "have" one rather than "are" it */
export function opLabel(op: RuleOp, p: RuleProp): string {
  const many = p.kind === 'tag' || (!!p.field?.many && (p.kind === 'choice' || p.kind === 'user' || p.kind === 'record'));
  switch (op) {
    case 'is':
      return p.kind === 'number' ? '=' : many ? 'has' : 'is';
    case 'isNot':
      return p.kind === 'number' ? '≠' : many ? 'doesn’t have' : 'is not';
    case 'contains':
      return 'contains';
    case 'notContains':
      return 'doesn’t contain';
    case 'lt':
      return p.kind === 'date' ? 'before' : '<';
    case 'gt':
      return p.kind === 'date' ? 'after' : '>';
    case 'lte':
      return p.kind === 'date' ? 'on or before' : '≤';
    case 'gte':
      return p.kind === 'date' ? 'on or after' : '≥';
    case 'empty':
      return 'is empty';
    case 'notEmpty':
      return 'is not empty';
    case 'checked':
      return 'is checked';
    case 'unchecked':
      return 'isn’t checked';
  }
}

/** a rule's value as a person reads it: a person's name for a handle, "Nov 14" for a date */
export function valueLabel(rule: FilterRule, p: RuleProp, members: Member[] = []): string {
  const v = rule.value ?? '';
  switch (p.kind) {
    case 'date':
      return dateLabel(v);
    case 'tag':
      return '#' + v;
    case 'user': {
      if (/^@?me$/i.test(v)) return 'me';
      const n = norm(v.replace(/^@/, ''));
      return members.find((m) => m.id === v || norm(m.handle) === n || norm(m.name) === n || (m.email && norm(m.email) === n))?.name ?? v;
    }
    default:
      return typedValue(p, rule.op) && p.kind !== 'number' ? `“${v}”` : v;
  }
}

/** "Status" · "is not" · "Closed", for the filter chips under a view's tabs */
export function ruleWords(rule: FilterRule, c: Collection, members: Member[] = []): { prop: string; cond: string; value?: string } | null {
  const p = ruleProps(c).find((x) => x.id === rule.prop);
  if (!p) return null;
  return { prop: p.label, cond: opLabel(rule.op, p), value: needsValue(rule.op) ? valueLabel(rule, p, members) : undefined };
}
