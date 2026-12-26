// The query language (compatible with Thymer's): words, "phrases", #tags, @filters,
// @Collection.Property=value comparisons, date ranges, AND / OR / NOT and parentheses.
import type { Block, Collection, Field, Member, Page } from './types';
import { TASK_FLAGS } from './types';
import type { Store } from './store';
import { parseDate, parseTime, todayIso, type DateRange } from './dates';
import { parseInline, plainText } from './inline';
import { fileName } from './fileUsage';
import { norm, pageTexts, pageTags, titleRank } from './pagesearch';
import { closest } from './closest';
import { hidesArchived } from './archive';

export type QNode =
  | { type: 'and' | 'or'; items: QNode[] }
  | { type: 'not'; item: QNode }
  | { type: 'word'; v: string; phrase?: boolean }
  | { type: 'tag'; v: string }
  | { type: 'filter'; name: string; prop?: string; op?: string; value?: string; quoted?: boolean; at?: FilterSpans };

/** where a filter's parts are in the query text, quotes included: [start, end) */
export interface FilterSpans {
  name: [number, number];
  prop?: [number, number];
  value?: [number, number];
}

/** A correction to offer: put `insert` in place of the query text from `start` to `end`. `label` names it to a person. */
export interface QueryFix {
  start: number;
  end: number;
  insert: string;
  label: string;
}

/** What is wrong with a query, in words a person can act on. `message` is the whole of it: `problem`, then
    "Did you mean …?" when there is a `fix`, or else a line of help. */
export interface QueryProblem {
  message: string;
  problem: string;
  fix?: QueryFix;
}

export class QueryError extends Error {
  problem: string;
  fix?: QueryFix;
  constructor(problem: string, fix?: QueryFix, help?: string) {
    super(fix ? `${problem} Did you mean ${fix.label}?` : help ? `${problem} ${help}` : problem);
    this.problem = problem;
    this.fix = fix;
  }
}

const asProblem = (e: unknown): QueryProblem => {
  const err = e as Error;
  return err instanceof QueryError ? { message: err.message, problem: err.problem, fix: err.fix } : { message: err.message, problem: err.message };
};

/** a collection or property name as the query language reads it back */
export const quoteName = (s: string) => (/[\s"().=<>!:]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);
/** a value as the query language reads it back */
export const quoteValue = (s: string) => (/[\s"()]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/** "a, b, c and 4 more": enough of a list to recognise, short enough to read in one line */
function someOf(names: string[], max = 6): string {
  return names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', ');
}

const DATE_WORDS = ['today', 'tomorrow', 'yesterday', 'this week', 'next week', 'last week', 'this month', 'next month', 'last month', 'this year', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

// ---------------- lexer / parser ----------------

type Tok = { k: 'lp' | 'rp' | 'and' | 'or' | 'not' } | { k: 'term'; node: QNode };

const OPS = ['===', '!==', '==', '!=', '<=', '>=', '<', '>', '=', ':'];

function readQuoted(s: string, i: number): [string, number] {
  // s[i] === '"'
  let j = i + 1;
  let out = '';
  while (j < s.length && s[j] !== '"') {
    if (s[j] === '\\' && j + 1 < s.length) j++;
    out += s[j++];
  }
  return [out, j + 1]; // unclosed quote counts as closed
}

function readBare(s: string, i: number, stop: RegExp): [string, number] {
  let j = i;
  while (j < s.length && !stop.test(s[j])) j++;
  return [s.slice(i, j), j];
}

export function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '(') {
      toks.push({ k: 'lp' });
      i++;
      continue;
    }
    if (c === ')') {
      toks.push({ k: 'rp' });
      i++;
      continue;
    }
    if (src.startsWith('&&', i)) {
      toks.push({ k: 'and' });
      i += 2;
      continue;
    }
    if (src.startsWith('||', i)) {
      toks.push({ k: 'or' });
      i += 2;
      continue;
    }
    if (c === '!' && src[i + 1] !== '=') {
      toks.push({ k: 'not' });
      i++;
      continue;
    }
    if (c === '"') {
      const [v, j] = readQuoted(src, i);
      toks.push({ k: 'term', node: { type: 'word', v, phrase: true } });
      i = j;
      continue;
    }
    if (c === '#') {
      const [v, j] = readBare(src, i + 1, /[\s()]/);
      toks.push({ k: 'term', node: { type: 'tag', v: v.replace(/^\[\[|\]\]$/g, '') } });
      i = j;
      continue;
    }
    if (c === '@') {
      i++;
      let name: string;
      let quotedName = false;
      const end = (j: number) => Math.min(j, src.length); // an unclosed quote ends where the text does
      const at: FilterSpans = { name: [i, i] };
      if (src[i] === '"') {
        [name, i] = readQuoted(src, i);
        quotedName = true;
      } else [name, i] = readBare(src, i, /[\s()=<>!:"]/);
      at.name[1] = end(i);
      let prop: string | undefined;
      // @Collection.Property or @Collection."Property name"
      if (!quotedName) {
        const dot = name.indexOf('.');
        if (dot > 0 && !/^\d{4}-\d{2}-\d{2}\.\./.test(name)) {
          prop = name.slice(dot + 1);
          name = name.slice(0, dot);
          at.name[1] = at.name[0] + dot;
          at.prop = [at.name[1] + 1, i];
          if (!prop && src[i] === '"') [prop, i] = readQuoted(src, i);
          at.prop[1] = end(i);
        }
      } else if (src[i] === '.') {
        i++;
        at.prop = [i, i];
        if (src[i] === '"') [prop, i] = readQuoted(src, i);
        else [prop, i] = readBare(src, i, /[\s()=<>!:"]/);
        at.prop[1] = end(i);
      }
      // operator?
      let j = i;
      while (j < src.length && src[j] === ' ') j++;
      const op = OPS.find((o) => src.startsWith(o, j));
      const node: QNode = { type: 'filter', name, prop, quoted: quotedName, at };
      if (op) {
        j += op.length;
        while (j < src.length && src[j] === ' ') j++;
        const valueStart = j;
        let value: string;
        let quoted = false;
        if (src[j] === '"') {
          [value, j] = readQuoted(src, j);
          quoted = true;
          // @sort="Due date":desc — the direction belongs to the sort, not to the words after it
          const dir = name.toLowerCase() === 'sort' && /^:(asc|desc)(?![^\s()])/i.exec(src.slice(j));
          if (dir) {
            value += dir[0];
            j += dir[0].length;
          }
        } else [value, j] = readBare(src, j, /[\s()]/);
        node.op = op === '==' ? '=' : op === ':' ? '=' : op;
        node.value = value;
        node.quoted = quoted;
        at.value = [valueStart, end(j)];
        i = j;
      }
      toks.push({ k: 'term', node });
      continue;
    }
    const [w, j] = readBare(src, i, /[\s()"]/);
    i = j;
    const lw = w.toLowerCase();
    if (lw === 'and') toks.push({ k: 'and' });
    else if (lw === 'or') toks.push({ k: 'or' });
    else if (lw === 'not') toks.push({ k: 'not' });
    else toks.push({ k: 'term', node: { type: 'word', v: w } });
  }
  return toks;
}

/** far beyond any query people write: every term is checked against every page and line */
const MAX_QUERY = 4000;

export function parseQuery(src: string): QNode | null {
  if (src.length > MAX_QUERY) throw new Error(`That search is too long. Keep it under ${MAX_QUERY} characters.`);
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const parseOr = (): QNode | null => {
    const items: QNode[] = [];
    let a = parseAnd();
    if (a) items.push(a);
    while (peek()?.k === 'or') {
      p++;
      a = parseAnd();
      if (a) items.push(a);
    }
    return items.length === 0 ? null : items.length === 1 ? items[0] : { type: 'or', items };
  };
  const parseAnd = (): QNode | null => {
    const items: QNode[] = [];
    while (p < toks.length) {
      const t = peek();
      if (t.k === 'or' || t.k === 'rp') break;
      if (t.k === 'and') {
        p++;
        continue;
      }
      const n = parseNot();
      if (n) items.push(n);
    }
    return items.length === 0 ? null : items.length === 1 ? items[0] : { type: 'and', items };
  };
  const parseNot = (): QNode | null => {
    const t = peek();
    if (!t) return null;
    if (t.k === 'not') {
      p++;
      const n = parseNot();
      return n ? { type: 'not', item: n } : null;
    }
    if (t.k === 'lp') {
      p++;
      const n = parseOr();
      if (peek()?.k === 'rp') p++; // missing ) is added for you
      return n;
    }
    if (t.k === 'term') {
      p++;
      return t.node;
    }
    p++;
    return null;
  };
  const root = parseOr();
  while (p < toks.length) {
    // stray ')' — skip and continue
    p++;
  }
  return root;
}

// ---------------- evaluation ----------------

export interface QueryContext {
  store: Store;
  members: Member[];
  me?: string; // member id
  vars?: Record<string, string>;
  now?: Date;
  weekStart?: number;
  /** restrict to one collection (view filters) */
  collectionId?: string;
  /** archived pages and their lines too, as if the query said `@archived OR NOT @archived` (shared/archive.ts) */
  includeArchived?: boolean;
}

export interface QueryResult {
  pages: Page[];
  blocks: Block[];
  /** every match, pages and lines, before the limit */
  total: number;
  /** how many of them are pages */
  pageTotal: number;
  /** the query said how to order its results (@sort): views keep that order rather than their own */
  sorted?: boolean;
  error?: string;
}

const FLAG_ALIASES: Record<string, string> = Object.fromEntries(TASK_FLAGS.map((f) => [f.query, f.status]));
FLAG_ALIASES['wip'] = 'inprogress';

const TYPE_FILTERS: Record<string, (b: Block) => boolean> = {
  heading: (b) => b.type === 'heading',
  text: (b) => b.type === 'text',
  quote: (b) => b.type === 'quote',
  list: (b) => b.type === 'text' || b.type === 'numbered',
  ulist: (b) => b.type === 'text',
  olist: (b) => b.type === 'numbered',
  task: (b) => b.type === 'task',
  image: (b) => b.type === 'image',
  file: (b) => b.type === 'file',
  artifact: (b) => b.type === 'artifact',
  code: (b) => b.type === 'code',
};

export const KEYWORDS = new Set([
  'page', 'document', 'record', 'task', 'todo', 'done', 'due', 'overdue', 'assigned', 'unassigned', 'scheduled', 'me', 'mention',
  'link', 'linkto', 'type', 'collection', 'text', 'date', 'time', 'created_at', 'modified_at', 'created_by', 'modified_by', 'hashtag',
  'guid', 'pguid', 'rguid', 'backref', 'archived', 'heading', 'quote', 'list', 'ulist', 'olist', 'image', 'file', 'artifact', 'code', 'sort', ...Object.keys(FLAG_ALIASES),
]);

/** A query's positive words, phrases and #tags (tags keep their #): what a search highlights and ranks by. */
export function searchTerms(src: string | QNode | null): string[] {
  let ast: QNode | null;
  try {
    ast = typeof src === 'string' ? parseQuery(src) : src;
  } catch {
    return [];
  }
  const out: string[] = [];
  const walk = (n: QNode | null, neg: boolean) => {
    if (!n) return;
    if (n.type === 'word' && !neg) out.push(n.v);
    else if (n.type === 'tag' && !neg) out.push('#' + n.v);
    else if (n.type === 'not') walk(n.item, !neg);
    else if (n.type === 'and' || n.type === 'or') n.items.forEach((i) => walk(i, neg));
  };
  walk(ast, false);
  return out;
}

/** The properties of a collection that a query filters on (@Projects.Status="Done", @Projects."Due date" < today),
    in the order written: what a result of that query should show. */
export function filteredFields(src: string, c: Collection): Field[] {
  let ast: QNode | null;
  try {
    ast = parseQuery(src);
  } catch {
    return [];
  }
  const out: Field[] = [];
  const walk = (n: QNode | null) => {
    if (!n) return;
    if (n.type === 'not') walk(n.item);
    else if (n.type === 'and' || n.type === 'or') n.items.forEach(walk);
    else if (n.type === 'filter' && n.prop !== undefined && norm(n.name) === norm(c.name)) {
      const l = norm(n.prop);
      const f = c.fields.find((x) => norm(x.label) === l || x.id === n.prop);
      if (f && !out.includes(f)) out.push(f);
    }
  };
  walk(ast);
  return out;
}

const hasFilter = (n: QNode | null): boolean => !!n && (n.type === 'filter' || (n.type === 'not' ? hasFilter(n.item) : n.type === 'and' || n.type === 'or' ? n.items.some(hasFilter) : false));

function hasPositivePage(n: QNode | null, neg = false): boolean {
  if (!n) return false;
  if (n.type === 'filter') return !neg && !n.prop && !n.op && ['page', 'document', 'record'].includes(n.name.toLowerCase());
  if (n.type === 'not') return hasPositivePage(n.item, !neg);
  if (n.type === 'and' || n.type === 'or') return n.items.some((i) => hasPositivePage(i, neg));
  return false;
}

interface Item {
  page: Page;
  block?: Block;
  /** cached */
  _text?: string;
  _dates?: string[];
}

class Evaluator {
  private collectionsByName = new Map<string, Collection>();
  private today: string;
  private dateCache = new Map<string, DateRange | null>();
  private pageText: (p: Page) => string;
  constructor(private ctx: QueryContext) {
    this.pageText = pageTexts(ctx.store, ctx.members);
    for (const c of ctx.store.liveCollections()) this.collectionsByName.set(norm(c.name), c);
    this.today = ctx.now ? new Date(ctx.now).toISOString().slice(0, 10) : todayIso();
  }

  private date(s: string) {
    if (!this.dateCache.has(s)) this.dateCache.set(s, parseDate(s, this.ctx.now, this.ctx.weekStart ?? 1));
    return this.dateCache.get(s)!;
  }

  private sub(v: string | undefined): string | undefined {
    if (v === undefined) return v;
    if (v.startsWith('$') && this.ctx.vars) return this.ctx.vars[v.slice(1)] ?? v;
    return v;
  }

  member(v: string | undefined): Member | undefined {
    if (!v) return undefined;
    v = this.sub(v)!;
    if (v === '@me' || v === 'me') return this.ctx.members.find((m) => m.id === this.ctx.me);
    const n = norm(v.replace(/^@/, ''));
    return this.ctx.members.find((m) => m.id === v || norm(m.handle) === n || norm(m.name) === n || (m.email && norm(m.email) === n));
  }

  /** validate the tree once, throwing helpful errors */
  validate(n: QNode | null) {
    if (!n) return;
    if (n.type === 'and' || n.type === 'or') n.items.forEach((i) => this.validate(i));
    else if (n.type === 'not') this.validate(n.item);
    else if (n.type === 'filter') {
      const name = n.name.toLowerCase();
      const fix = (span: [number, number] | undefined, insert: string | undefined, label = insert): QueryFix | undefined =>
        span && insert !== undefined && label !== undefined ? { start: span[0], end: span[1], insert, label } : undefined;
      if (n.prop !== undefined) {
        const c = this.collectionsByName.get(norm(n.name));
        if (!c) {
          const names = [...this.collectionsByName.values()].map((x) => x.name);
          const near = closest(n.name, names);
          throw new QueryError(`No collection named "${n.name}".`, fix(n.at?.name, near && quoteName(near), near), `Collections: ${someOf(names)}.`);
        }
        const builtIn = ['title', 'created', 'modified'].includes(n.prop.toLowerCase());
        if (!builtIn && !this.field(c, n.prop)) {
          const props = [...c.fields.filter((x) => x.type !== 'formula').map((x) => x.label), 'Title', 'Created', 'Modified'];
          if (!n.prop.trim()) throw new QueryError(`@${quoteName(c.name)}. needs a property after the dot.`, undefined, `Properties: ${someOf(props)}.`);
          const near = closest(n.prop, props);
          throw new QueryError(`${c.name} has no property "${n.prop}".`, fix(n.at?.prop, near && quoteName(near), near), `Properties: ${someOf(props)}.`);
        }
        const f = this.field(c, n.prop);
        if (f?.type === 'formula') throw new QueryError(`${f.label} is a formula, and a formula can't be filtered on.`);
        if (f?.type === 'choice' && n.value && n.op && !f.choices?.some((ch) => norm(ch.label) === norm(n.value!))) {
          const options = (f.choices ?? []).map((ch) => ch.label);
          const near = closest(n.value, options);
          throw new QueryError(`${f.label} has no option "${n.value}".`, fix(n.at?.value, near && quoteValue(near), near), `Options: ${someOf(options)}.`);
        }
        // the dates a comparison is made with, checked here so that a date nobody can read is an error whatever the data
        const value = this.sub(n.value) ?? '';
        if (!f && builtIn && n.prop.toLowerCase() !== 'title') this.checkDate(n, value);
        else if (f?.type === 'datetime' && n.op && value !== '') this.checkDate(n, value);
        return;
      }
      if (name === 'sort')
        throw new QueryError(
          '@sort orders the whole query, so it can\'t go inside OR, NOT or brackets.',
          undefined,
          'Put it beside the rest: (@todo OR @due) @sort=due.',
        );
      if (KEYWORDS.has(name)) {
        if (n.op && (name === 'due' || name === 'date')) this.checkDate(n, this.sub(n.value) ?? '');
        if (n.op && n.value && (name === 'created_at' || name === 'modified_at')) this.checkDate(n, this.sub(n.value)!);
        return;
      }
      if (n.name.startsWith('$')) return;
      if (this.date(n.name.replace(/^-/, 'last ')) || parseTime(n.name)) return;
      if (this.collectionsByName.has(norm(n.name))) return;
      if (this.member(n.name)) return;
      if (!n.name) throw new QueryError('@ needs a filter after it, such as @todo.');
      // what it could have been: a filter, a collection, a person or a date word
      const collections = [...this.collectionsByName.values()].map((x) => x.name);
      const near = closest(n.name, [...KEYWORDS, ...collections, ...this.ctx.members.map((m) => m.handle), 'today', 'tomorrow', 'yesterday', 'thisweek', 'nextweek', 'lastweek', 'thismonth']);
      const asTyped = near && collections.includes(near) ? quoteName(near) : near;
      throw new QueryError(`Unknown filter @${n.name}.`, fix(n.at?.name, asTyped, asTyped && '@' + asTyped), 'Type @ to see the filters there are.');
    }
  }

  /** a date a filter compares with must be one `parseDate` reads; a `$variable` nobody filled in is left to the evaluation */
  private checkDate(n: Extract<QNode, { type: 'filter' }>, value: string) {
    if (value.startsWith('$')) return;
    if (this.date(value.replace(/^@/, '').replace(/^-/, 'last '))) return;
    throw this.dateError(value, n);
  }

  private dateError(value: string, n?: Extract<QNode, { type: 'filter' }>): QueryError {
    const help = `Try today, tomorrow, "next week" or ${this.today}.`;
    if (!value.trim()) {
      const what = n ? `@${n.name}${n.prop !== undefined ? '.' + n.prop : ''}${n.op ? ' ' + n.op : ''}` : 'This filter';
      return new QueryError(`${what} needs a date to compare with.`, undefined, help);
    }
    const near = closest(value, DATE_WORDS);
    const span = n?.at?.value;
    return new QueryError(`Can't read "${value}" as a date.`, span && near ? { start: span[0], end: span[1], insert: quoteValue(near), label: near } : undefined, help);
  }

  field(c: Collection, label: string): Field | undefined {
    const l = norm(label);
    return c.fields.find((f) => norm(f.label) === l || f.id === label);
  }

  text(it: Item): string {
    if (it._text === undefined) {
      if (it.block) {
        const s = this.ctx.store;
        const b = it.block;
        // an image or file line is also found by its file's name, which is only in its address
        const named = (b.type === 'image' || b.type === 'file') && b.url ? ' ' + fileName(b.url) : '';
        it._text = norm(plainText(parseInline(b.text ?? ''), (id) => s.block(id)?.text) + named);
      } else it._text = this.pageText(it.page); // a page's title and its property values as displayed
    }
    return it._text;
  }

  dates(it: Item): string[] {
    if (!it._dates) {
      if (it.block) it._dates = this.ctx.store.refsOf(it.block.id)?.dates ?? [];
      else {
        const out: string[] = [];
        const c = this.ctx.store.collection(it.page.collectionId);
        for (const f of c?.fields ?? []) {
          if (f.type !== 'datetime') continue;
          const v = it.page.props?.[f.id];
          for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'string' && x) out.push(x.slice(0, 10));
        }
        if (it.page.journalDate) out.push(it.page.journalDate);
        it._dates = out;
      }
    }
    return it._dates;
  }

  isDone(b: Block) {
    return b.type === 'task' && b.status === 'done';
  }
  isOpenTask(b: Block) {
    return b.type === 'task' && b.status !== 'done';
  }

  mentions(b: Block): Member[] {
    const r = this.ctx.store.refsOf(b.id);
    if (!r) return [];
    return r.mentions.map((m) => this.member(m)).filter(Boolean) as Member[];
  }

  scheduledUsers(b: Block): string[] {
    return (b.scheduled ?? []).map((pid) => this.ctx.store.page(pid)?.journalUser).filter(Boolean) as string[];
  }

  cmpRange(values: string[], op: string, r: DateRange): boolean {
    if (!values.length) return op === '!=' ? true : false;
    switch (op) {
      case '=':
        return values.some((v) => v >= r.from && v <= r.to);
      case '!=':
        return values.every((v) => v < r.from || v > r.to);
      case '<':
        return values.every((v) => v < r.from);
      case '<=':
        return values.some((v) => v <= r.to);
      case '>':
        return values.every((v) => v > r.to);
      case '>=':
        return values.some((v) => v >= r.from);
    }
    return false;
  }

  eval(n: QNode, it: Item): boolean {
    switch (n.type) {
      case 'and':
        return n.items.every((i) => this.eval(i, it));
      case 'or':
        return n.items.some((i) => this.eval(i, it));
      case 'not':
        return !this.eval(n.item, it);
      case 'word':
        return this.text(it).includes(norm(n.v));
      case 'tag': {
        // a line's #tags, or the tags in a page's tag properties
        const tags = it.block ? (this.ctx.store.refsOf(it.block.id)?.tags ?? []) : pageTags(it.page, this.ctx.store);
        const q = norm(n.v);
        if (q.endsWith('/') || q.endsWith('-')) return tags.some((t) => norm(t).startsWith(q));
        return tags.some((t) => norm(t) === q);
      }
      case 'filter':
        return this.filter(n, it);
    }
  }

  filter(n: Extract<QNode, { type: 'filter' }>, it: Item): boolean {
    const b = it.block;
    const store = this.ctx.store;
    const name = n.name.toLowerCase();
    const value = this.sub(n.value);
    const op = n.op;

    if (n.prop !== undefined) return this.propFilter(n, it);

    switch (name) {
      case 'page':
      case 'document':
      case 'record':
        return !b;
      case 'task':
        return !!b && b.type === 'task';
      case 'todo':
        return !!b && this.isOpenTask(b);
      case 'due':
        if (op) return !!b && this.isOpenTask(b) && this.cmpDate(this.dates(it), op, value!);
        return !!b && this.isOpenTask(b) && this.dates(it).length > 0;
      case 'overdue': {
        if (!b || !this.isOpenTask(b)) return false;
        const d = this.dates(it);
        return d.length > 0 && d.every((x) => x < this.today);
      }
      case 'assigned':
        return !!b && b.type === 'task' && this.mentions(b).length > 0;
      case 'unassigned':
        return !!b && b.type === 'task' && this.mentions(b).length === 0;
      case 'scheduled': {
        if (!b || b.type !== 'task') return false;
        if (!op) return (b.scheduled ?? []).length > 0;
        const target = value?.startsWith('$') ? value : value;
        // $journalpage etc. may be page ids
        if (target && store.page(target)) return (b.scheduled ?? []).includes(target);
        const m = this.member(target);
        const has = !!m && this.scheduledUsers(b).includes(m.id);
        return op === '!=' ? !has : has;
      }
      case 'me': {
        if (!b) return false;
        return this.mentions(b).some((m) => m.id === this.ctx.me);
      }
      case 'mention': {
        if (!b) return false;
        if (!op) return this.mentions(b).length > 0;
        const m = this.member(value);
        const has = !!m && this.mentions(b).some((x) => x.id === m.id);
        return op === '!=' ? !has : has;
      }
      case 'created_by':
      case 'modified_by': {
        const e = b ?? it.page;
        const who = name === 'created_by' ? e.createdBy : e.updatedBy;
        const m = this.member(value);
        const has = !!m && who === m.id;
        return op === '!=' ? !has : has;
      }
      case 'created_at':
      case 'modified_at': {
        if (!op || !value) return false;
        const e = b ?? it.page;
        const ts = name === 'created_at' ? e.createdAt : e.updatedAt;
        if (!ts) return false;
        const d = new Date(ts);
        const isoD = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return this.cmpDate([isoD], op, value);
      }
      case 'date':
        if (!op) return this.dates(it).length > 0;
        return this.cmpDate(this.dates(it), op, value!);
      case 'time': {
        if (!b) return false;
        const times = store.refsOf(b.id)?.times ?? [];
        const tr = value ? this.timeRange(value) : null;
        if (!tr) return false;
        const hit = times.some((t) => {
          const [h, m] = t.split(':').map(Number);
          const v = h * 60 + m;
          return v >= tr.from && v <= tr.to;
        });
        return op === '!=' ? !hit : hit;
      }
      case 'link': {
        if (!b) return false;
        const links = store.refsOf(b.id)?.links ?? [];
        if (!op) return links.length > 0;
        const hit = links.some((l) => norm(l).includes(norm(value ?? '')));
        return op === '!=' || op === '!==' ? !hit : hit;
      }
      case 'linkto':
      case 'backref': {
        const target = value ?? '';
        const hit = (name === 'backref' && (b ? b.pageId === target || b.id === target : it.page.id === target)) || this.linksTo(it, target);
        return op === '!=' || op === '!==' ? !hit : hit;
      }
      case 'type': {
        if (!b) return (value ?? '').toLowerCase() === 'document';
        const f = TYPE_FILTERS[(value ?? '').toLowerCase()];
        const hit = !!f && f(b);
        return op === '!=' ? !hit : hit;
      }
      case 'collection': {
        const c = this.collectionsByName.get(norm(value ?? ''));
        const hit = !!c && it.page.collectionId === c.id;
        return op === '!=' ? !hit : hit;
      }
      case 'text': {
        const t = b ? norm(b.text ?? '') : norm(it.page.title ?? '');
        const v = norm(value ?? '');
        switch (op) {
          case '===':
            return t === v;
          case '!==':
            return t !== v;
          case '!=':
            return !t.includes(v);
          default:
            return t.includes(v);
        }
      }
      case 'hashtag':
        return this.eval({ type: 'tag', v: value ?? '' }, it) !== (op === '!=');
      case 'guid':
        return (b ? b.id : it.page.id) === value;
      case 'pguid':
        return !!b && (b.parentId ?? b.pageId) === value;
      case 'rguid':
        return it.page.id === value;
      case 'archived':
        // a page that's archived, and the lines on it; without this filter they're left out (shared/archive.ts)
        return !!it.page.archivedAt;
    }
    if (FLAG_ALIASES[name]) {
      if (!b || b.type !== 'task') return false;
      return (b.status ?? 'todo') === FLAG_ALIASES[name];
    }
    if (TYPE_FILTERS[name]) return !!b && TYPE_FILTERS[name](b);
    if (n.name.startsWith('$')) {
      // a variable used bare, e.g. @$currentpage => linkto
      const v = this.sub(n.name);
      return !!v && this.linksTo(it, v);
    }
    // date words: @today, @thisweek, @"next monday", @-tuesday
    const r = this.date(n.name.replace(/^-/, 'last '));
    if (r && !this.collectionsByName.has(norm(n.name))) {
      if (r.time && !b) return false;
      return this.dates(it).some((d) => d >= r.from && d <= r.to);
    }
    const tr = parseTime(n.name);
    if (tr) return this.filter({ type: 'filter', name: 'time', op: '=', value: n.name }, it);
    const c = this.collectionsByName.get(norm(n.name));
    if (c) return it.page.collectionId === c.id;
    const m = this.member(n.name);
    if (m) return !!b && this.mentions(b).some((x) => x.id === m.id);
    return false;
  }

  timeRange(v: string) {
    const r = parseTime(v);
    if (r) return r;
    const m = /^(.+?) to (.+)$/.exec(v);
    if (m) {
      const a = parseTime(m[1]);
      const b2 = parseTime(m[2]);
      if (a && b2) return { from: a.from, to: b2.to };
    }
    return null;
  }

  cmpDate(values: string[], op: string, v: string): boolean {
    const r = this.date(v.replace(/^@/, '').replace(/^-/, 'last '));
    if (!r) throw this.dateError(v);
    return this.cmpRange(values, op === '===' ? '=' : op === '!==' ? '!=' : op, r);
  }

  linksTo(it: Item, target: string): boolean {
    const store = this.ctx.store;
    // target may be a page id, block id, or title
    let page = store.page(target);
    const block = page ? undefined : store.block(target);
    if (!page && !block) page = store.pageByTitle(target);
    if (!page && !block) {
      // collection link: $currentcollection
      const c = store.collection(target) ?? this.collectionsByName.get(norm(target));
      if (c && it.block) {
        const r = store.refsOf(it.block.id);
        return !!r?.pages.some((t) => store.pageByTitle(t)?.collectionId === c.id);
      }
      // substring title match (Thymer semantics)
      const n = norm(target);
      if (it.block) return !!store.refsOf(it.block.id)?.pages.some((t) => norm(t).includes(n));
      return this.pageLinkProps(it.page).some((p) => norm(p.title).includes(n));
    }
    if (it.block) {
      const r = store.refsOf(it.block.id);
      if (!r) return false;
      if (page) {
        if (r.pages.some((t) => t.toLowerCase() === page!.title.toLowerCase())) return true;
        if ((it.block.scheduled ?? []).includes(page.id)) return true;
        return false;
      }
      return r.blocks.includes(block!.id);
    }
    if (page) return this.pageLinkProps(it.page).some((p) => p.id === page!.id);
    return false;
  }

  pageLinkProps(p: Page): Page[] {
    const c = this.ctx.store.collection(p.collectionId);
    const out: Page[] = [];
    for (const f of c?.fields ?? []) {
      if (f.type !== 'record') continue;
      const v = p.props?.[f.id];
      for (const id of Array.isArray(v) ? v : [v]) {
        const lp = typeof id === 'string' ? this.ctx.store.page(id) : undefined;
        if (lp) out.push(lp);
      }
    }
    if (p.parentId) {
      const parent = this.ctx.store.page(p.parentId);
      if (parent) out.push(parent);
    }
    return out;
  }

  propFilter(n: Extract<QNode, { type: 'filter' }>, it: Item): boolean {
    const c = this.collectionsByName.get(norm(n.name))!;
    if (it.page.collectionId !== c.id) return false;
    const op = n.op ?? '!=';
    const raw = this.sub(n.value) ?? '';
    const pl = n.prop!.toLowerCase();
    const p = it.page;
    if (pl === 'title') return this.textCmp([p.title ?? ''], op, raw);
    if (pl === 'created' || pl === 'modified') {
      const ts = pl === 'created' ? p.createdAt : p.updatedAt;
      const d = new Date(ts);
      return this.cmpDate([`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`], op, raw);
    }
    const f = this.field(c, n.prop!)!;
    const v = p.props?.[f.id];
    const vals = (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]) as unknown[];
    if (!n.op) return vals.length > 0;
    if (raw === '') return op.startsWith('!') ? vals.length > 0 : vals.length === 0;
    switch (f.type) {
      case 'number': {
        const x = Number(raw);
        const nums = vals.map(Number);
        switch (op) {
          case '=':
          case '===':
            return nums.some((y) => y === x);
          case '!=':
          case '!==':
            return nums.every((y) => y !== x);
          case '<':
            return nums.some((y) => y < x);
          case '<=':
            return nums.some((y) => y <= x);
          case '>':
            return nums.some((y) => y > x);
          case '>=':
            return nums.some((y) => y >= x);
        }
        return false;
      }
      case 'choice': {
        const ch = f.choices?.find((c2) => norm(c2.label) === norm(raw));
        const hit = !!ch && vals.includes(ch.id);
        return op.startsWith('!') ? !hit : hit;
      }
      case 'user': {
        const m = this.member(raw);
        const hit = !!m && vals.includes(m.id);
        return op.startsWith('!') ? !hit : hit;
      }
      case 'record': {
        const titles = vals.map((id) => this.ctx.store.page(String(id))?.title ?? '');
        // = matches part of a linked page's title; === the whole title ("Ann" is not "Annabel")
        const whole = op === '===' || op === '!==';
        const hit = titles.some((t) => (whole ? norm(t) === norm(raw) : norm(t).includes(norm(raw))));
        return op.startsWith('!') ? !hit : hit;
      }
      case 'tag': {
        const q = norm(raw.replace(/^#/, ''));
        const hit = vals.some((t) => {
          const x = norm(String(t).replace(/^#/, ''));
          return q.endsWith('/') ? x.startsWith(q) : x === q;
        });
        return op.startsWith('!') ? !hit : hit;
      }
      case 'datetime':
        return this.cmpDate(
          vals.map((x) => String(x).slice(0, 10)),
          op,
          raw,
        );
      case 'checkbox': {
        const want = ['true', 'yes', '1', 'checked'].includes(raw.toLowerCase());
        const hit = vals.some((x) => !!x === want) || (!vals.length && !want);
        return op.startsWith('!') ? !hit : hit;
      }
      default:
        return this.textCmp(vals.map(String), op, raw);
    }
  }

  /** check the @sort terms, and say how they order results */
  sorts(nodes: FilterNode[]): SortSpec[] {
    return nodes.map((n) => {
      const valueFix = (insert: string | undefined, label = insert): QueryFix | undefined =>
        n.at?.value && insert !== undefined && label !== undefined ? { start: n.at.value[0], end: n.at.value[1], insert, label } : undefined;
      if (!n.op || !n.value?.trim()) {
        const fix = n.at && { start: n.at.name[0], end: n.at.value?.[1] ?? n.at.name[1], insert: 'sort=due', label: '@sort=due' };
        throw new QueryError('@sort needs what to sort by.', fix, 'For example @sort=due, @sort=modified or @sort=Status.');
      }
      const { key, dir } = readSort(n.value);
      const k = SORT_ALIASES[key.toLowerCase()] ?? key.toLowerCase();
      if (SORT_KEYS[k]) return { key: k, desc: dir ? dir === 'desc' : SORT_KEYS[k].desc };
      // a property: Collection.Property, or a property name some collection has
      const dot = key.indexOf('.');
      if (dot > 0) {
        const c = this.collectionsByName.get(norm(key.slice(0, dot)));
        const prop = key.slice(dot + 1);
        if (c && this.field(c, prop)) return { key: 'prop', collection: c.id, prop, desc: dir === 'desc' };
        if (c) {
          const near = closest(prop, c.fields.map((f) => f.label));
          throw new QueryError(`${c.name} has no property "${prop}" to sort by.`, valueFix(near && quoteValue(`${c.name}.${near}`), near));
        }
      } else if (this.ctx.store.liveCollections().some((c) => this.field(c, key))) return { key: 'prop', prop: key, desc: dir === 'desc' };
      const props = [...new Set(this.ctx.store.liveCollections().flatMap((c) => c.fields.filter((f) => f.type !== 'formula').map((f) => f.label)))];
      const near = closest(key, [...Object.keys(SORT_KEYS), ...props]);
      throw new QueryError(`Can't sort by "${key}".`, valueFix(near && quoteValue(near), near), `Sort by ${Object.keys(SORT_KEYS).filter((x) => x !== 'page').join(', ')} or a property.`);
    });
  }

  /** the value an item sorts by under one @sort key */
  sortValue(spec: SortSpec, it: Item): SortValue {
    const b = it.block;
    const p = it.page;
    switch (spec.key) {
      case 'due': {
        const d = this.dates(it);
        return d.length ? [...d].sort()[0] : null;
      }
      case 'created':
        return (b ?? p).createdAt;
      case 'modified':
        return (b ?? p).updatedAt;
      case 'title':
      case 'page':
        return p.title ?? '';
      case 'text':
        return b ? plainText(parseInline(b.text ?? '')).trim() || null : (p.title ?? '');
      case 'done':
        return b?.closedAt ?? null;
    }
    // a property of the page (a line sorts by its page's)
    const c = this.ctx.store.collection(p.collectionId);
    if (!c || (spec.collection && c.id !== spec.collection)) return null;
    const f = this.field(c, spec.prop!);
    if (!f) return null;
    const v = p.props?.[f.id];
    const first = Array.isArray(v) ? v[0] : v;
    if (first === undefined || first === null || first === '') return null;
    switch (f.type) {
      case 'number':
        return Number.isFinite(Number(first)) ? Number(first) : null;
      case 'choice': {
        // options in the order the collection lists them, as a board shows its columns
        const i = (f.choices ?? []).findIndex((ch) => ch.id === first);
        return i < 0 ? null : i;
      }
      case 'user':
        return this.ctx.members.find((m) => m.id === first)?.name ?? String(first);
      case 'record':
        return this.ctx.store.page(String(first))?.title ?? null;
      case 'checkbox':
        return first ? 0 : 1;
      case 'datetime':
        return String(first);
      default:
        return String(first);
    }
  }

  /** order items by the @sort keys; ties keep the order they came in */
  sortItems<T>(specs: SortSpec[], items: T[], item: (x: T) => Item) {
    if (!specs.length) return;
    const keyed = items.map((x, i) => {
      const it = item(x);
      return { x, i, v: specs.map((s) => this.sortValue(s, it)) };
    });
    keyed.sort((a, b) => {
      for (let k = 0; k < specs.length; k++) {
        const c = cmpValues(a.v[k], b.v[k], specs[k].desc);
        if (c) return c;
      }
      return a.i - b.i;
    });
    keyed.forEach((k, i) => (items[i] = k.x));
  }

  textCmp(vals: string[], op: string, raw: string) {
    const r = norm(raw);
    const vs = vals.map(norm);
    switch (op) {
      case '=':
        return vs.some((v) => v.includes(r));
      case '===':
        return vs.some((v) => v === r);
      case '!=':
        return vs.every((v) => !v.includes(r));
      case '!==':
        return vs.every((v) => v !== r);
      case '<':
        return vs.some((v) => v < r);
      case '<=':
        return vs.some((v) => v <= r);
      case '>':
        return vs.some((v) => v > r);
      case '>=':
        return vs.some((v) => v >= r);
    }
    return false;
  }
}

// ---------------- @sort ----------------

/**
 * `@sort=<key>` orders a query's results. The key is a built-in (below) or a property (`Status`, or
 * `Projects.Status`); `:asc` or `:desc` after it, or `-` before it, says which way. Each key has its natural
 * direction: dates due soonest first, created and modified newest first, words A to Z. Things without a
 * value go last either way. Several @sort terms break ties in order.
 */
const SORT_KEYS: Record<string, { label: string; desc: boolean }> = {
  due: { label: 'due date, soonest first', desc: false },
  created: { label: 'newest first', desc: true },
  modified: { label: 'last changed first', desc: true },
  title: { label: 'page title, A to Z', desc: false },
  page: { label: 'page title, A to Z', desc: false },
  text: { label: 'the line’s text, A to Z', desc: false },
  done: { label: 'when it was done, latest first', desc: true },
};
const SORT_ALIASES: Record<string, string> = { closed: 'done', modified_at: 'modified', created_at: 'created', updated: 'modified', name: 'title' };

/** the @sort keys with what each one does, for suggestions and help */
export const SORT_KEY_HELP: { key: string; label: string; desc: boolean }[] = Object.entries(SORT_KEYS)
  .filter(([k]) => k !== 'page')
  .map(([key, v]) => ({ key, ...v }));

type FilterNode = Extract<QNode, { type: 'filter' }>;
export interface SortSpec {
  /** a built-in key, or a property */
  key: string;
  collection?: string;
  prop?: string;
  desc: boolean;
}

const isSort = (n: QNode): n is FilterNode => n.type === 'filter' && !n.prop && n.name.toLowerCase() === 'sort';

/** Take the @sort terms out of a query's top level: they order the results and match nothing themselves. */
export function splitSorts(ast: QNode | null): { ast: QNode | null; sorts: FilterNode[] } {
  if (!ast) return { ast, sorts: [] };
  if (isSort(ast)) return { ast: null, sorts: [ast] };
  if (ast.type !== 'and') return { ast, sorts: [] };
  const sorts = ast.items.filter(isSort);
  if (!sorts.length) return { ast, sorts };
  const rest = ast.items.filter((i) => !isSort(i));
  return { ast: rest.length === 0 ? null : rest.length === 1 ? rest[0] : { type: 'and', items: rest }, sorts };
}

/** what `@sort=…` says, before it is checked: `-due`, `due:desc`, `"Due date":asc` */
function readSort(raw: string): { key: string; dir?: 'asc' | 'desc' } {
  let v = raw.trim();
  let dir: 'asc' | 'desc' | undefined;
  if (v.startsWith('-')) {
    dir = 'desc';
    v = v.slice(1);
  }
  const m = /^(.*):(asc|desc)$/i.exec(v);
  if (m) {
    v = m[1];
    dir = m[2].toLowerCase() as 'asc' | 'desc';
  }
  return { key: v.replace(/^"|"$/g, ''), dir };
}

/** orders values the way a person expects: numbers by size, words without regard to case, empty last */
type SortValue = number | string | null;
const cmpValues = (a: SortValue, b: SortValue, desc: boolean) => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const c = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return desc ? -c : c;
};

/** What a query returns. `auto`: lines, or pages when it says @page. `search`: the same, and for a query of
    plain words (no @filters) the pages matching them by title and properties as well as the lines. */
export type QueryMode = 'auto' | 'pages' | 'lines' | 'search';

/** Match the metadata and individual lines of pages already selected and ordered by a page query.
 * In particular, a page date filter mustn't discard an older line on a newly published page. */
export function pageContentFilter(src: string, ctx: QueryContext) {
  const ast = parseQuery(src);
  if (!ast) throw new Error('Give a query to search for inside the selected pages.');
  if (splitSorts(ast).sorts.length) throw new Error('Put @sort in within_pages to order the matching pages.');
  const ev = new Evaluator(ctx);
  ev.validate(ast);
  return (page: Page, block?: Block) => ev.eval(ast, { page, block });
}

/** Apply a view's Refine query to a source line (or its page) and extra
 * searchable words without putting those words into the workspace index. */
export function sourceFilter(src: string, ctx: QueryContext): (page: Page, block: Block | undefined, extra: string) => boolean {
  // Sorts belong to the task list. This predicate only decides inclusion.
  const { ast } = splitSorts(parseQuery(src));
  const hideArchived = hidesArchived(ast, ctx.includeArchived);
  if (!ast) return page => !hideArchived || !page.archivedAt;
  const ev = new Evaluator(ctx);
  ev.validate(ast);
  return (page, block, extra) => {
    if (hideArchived && page.archivedAt) return false;
    const item: Item = { page, block };
    item._text = ev.text(item) + ' ' + norm(extra);
    return ev.eval(ast, item);
  };
}

export function runQuery(src: string, ctx: QueryContext, opts: { limit?: number; mode?: QueryMode } = {}): QueryResult {
  const limit = opts.limit ?? 100;
  const failed = (e: unknown): QueryResult => ({ pages: [], blocks: [], total: 0, pageTotal: 0, error: (e as Error).message });
  let ast: QNode | null;
  let sortNodes: FilterNode[];
  try {
    ({ ast, sorts: sortNodes } = splitSorts(parseQuery(src)));
  } catch (e) {
    return failed(e);
  }
  const ev = new Evaluator(ctx);
  let sorts: SortSpec[];
  try {
    ev.validate(ast);
    sorts = ev.sorts(sortNodes);
  } catch (e) {
    return failed(e);
  }
  const pageMode = opts.mode === 'pages' || (opts.mode !== 'lines' && hasPositivePage(ast));
  const terms = searchTerms(ast);
  // Searching plain words finds pages too: a query with a filter in it keeps its exact meaning, and one
  // with nothing but negations would match nearly every page.
  const alsoPages = opts.mode === 'search' && !pageMode && terms.length > 0 && !hasFilter(ast);
  const store = ctx.store;
  const pages: Page[] = [];
  const blocks: Block[] = [];
  let total = 0;
  const hideArchived = hidesArchived(ast, ctx.includeArchived);
  try {
    const livePages = ctx.collectionId ? store.pagesIn(ctx.collectionId) : store.livePages();
    for (const page of livePages) {
      if (hideArchived && page.archivedAt) continue;
      const c = store.collection(page.collectionId);
      if (!c || c.kind === 'dynamic') continue;
      if (pageMode) {
        if (!ast || ev.eval(ast, { page })) {
          total++;
          pages.push(page);
        }
        continue;
      }
      if (!ast) continue;
      if (alsoPages && ev.eval(ast, { page })) pages.push(page);
      for (const b of store.blocksOfPage(page.id)) {
        if (ev.eval(ast, { page, block: b })) {
          total++;
          blocks.push(b);
        }
      }
    }
  } catch (e) {
    return failed(e);
  }
  // newest first, ranked across every match before the limit cuts it
  blocks.sort((a, b) => b.updatedAt - a.updatedAt);
  // pages: the ones whose title answers the words first (see titleRank), then the newest
  const words = terms.filter((t) => !t.startsWith('#')).map(norm);
  const rank = new Map(words.length ? pages.map((p) => [p.id, titleRank(p, words)]) : []);
  pages.sort((a, b) => (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0) || b.updatedAt - a.updatedAt);
  // @sort reorders every match (ties keep the order above), again before the limit cuts it
  if (sorts.length) {
    ev.sortItems(sorts, blocks, (b) => ({ page: store.page(b.pageId)!, block: b }));
    ev.sortItems(sorts, pages, (page) => ({ page }));
  }
  return { pages: pages.slice(0, limit), blocks: blocks.slice(0, limit), total: pageMode ? total : total + pages.length, pageTotal: pages.length, sorted: sorts.length > 0 };
}

/** What is wrong with a query, or null when it can run. Reads the query and the workspace's names (collections,
    properties, options, people), never the pages and lines, so it costs the same however much there is. */
export function checkQuery(src: string, ctx: QueryContext): QueryProblem | null {
  if (!src.trim()) return null;
  try {
    const { ast, sorts } = splitSorts(parseQuery(src));
    const ev = new Evaluator(ctx);
    ev.validate(ast);
    ev.sorts(sorts);
  } catch (e) {
    return asProblem(e);
  }
  return null;
}

/** filter a set of pages with a query (view filters, dynamic collections) */
export function filterPages(src: string | undefined, pages: Page[], ctx: QueryContext): { pages: Page[]; error?: string } {
  let ast: QNode | null = null;
  const ev = new Evaluator(ctx);
  let error: string | undefined;
  try {
    // a view has its own order, so a @sort in its filter is checked and set aside
    let sorts: FilterNode[] = [];
    if (src?.trim()) ({ ast, sorts } = splitSorts(parseQuery(src)));
    ev.validate(ast);
    ev.sorts(sorts);
  } catch (e) {
    ast = null;
    error = (e as Error).message;
  }
  // archived pages are left out unless asked for (the view's "Show archived") or the filter names @archived
  if (hidesArchived(ast, ctx.includeArchived)) pages = pages.filter((p) => !p.archivedAt);
  if (error) return { pages, error };
  if (!ast) return { pages };
  try {
    return { pages: pages.filter((page) => ev.eval(ast!, { page })) };
  } catch (e) {
    return { pages, error: (e as Error).message };
  }
}

export const DEFAULT_UPCOMING_QUERY =
  '@todo && !@canceled && (@mention=$journaluser || @scheduled=$journaluser || (((@important || @alert) && @unassigned) || (@due && @unassigned && !@scheduled))) && ((!@due && (@important || @alert)) || (@due >= $journaldate && @due <= $journaldate) || @overdue) && @backref!=$journalpage';
