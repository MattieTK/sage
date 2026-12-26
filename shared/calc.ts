// Inline calculations: `hours = 6`, `rate = 80`, `total = hours * rate`, `total * 1.21 =`.
// A page is one calculation space; names can be used before they are defined.

type Tok = { k: 'num'; v: number } | { k: 'name'; v: string } | { k: 'op'; v: string };

function lex(s: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (num) {
      out.push({ k: 'num', v: parseFloat(num[1]) });
      i += num[1].length;
      continue;
    }
    const name = /^[A-Za-z_]\w*/.exec(s.slice(i));
    if (name) {
      out.push({ k: 'name', v: name[0] });
      i += name[0].length;
      continue;
    }
    if ('+-*/()'.includes(c)) {
      out.push({ k: 'op', v: c });
      i++;
      continue;
    }
    return null;
  }
  return out;
}

export type Resolver = (name: string) => number;

function evaluate(toks: Tok[], resolve: Resolver): number {
  let p = 0;
  const expr = (): number => {
    let v = term();
    while (toks[p]?.k === 'op' && (toks[p].v === '+' || toks[p].v === '-')) {
      const op = toks[p++].v;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const term = (): number => {
    let v = unary();
    while (toks[p]?.k === 'op' && (toks[p].v === '*' || toks[p].v === '/')) {
      const op = toks[p++].v;
      const r = unary();
      v = op === '*' ? v * r : r === 0 ? NaN : v / r;
    }
    return v;
  };
  const unary = (): number => {
    if (toks[p]?.k === 'op' && toks[p].v === '-') {
      p++;
      return -unary();
    }
    return atom();
  };
  const atom = (): number => {
    const t = toks[p++];
    if (!t) throw new Error('eof');
    if (t.k === 'num') return t.v;
    if (t.k === 'name') return resolve(t.v);
    if (t.v === '(') {
      const v = expr();
      if (toks[p]?.v === ')') p++;
      return v;
    }
    throw new Error('syntax');
  };
  const v = expr();
  if (p < toks.length) throw new Error('trailing');
  return v;
}

export interface CalcSpan {
  name?: string;
  expr: string;
  show: boolean;
}

/** classify an inline code span; null if it isn't a calculation */
export function parseCalc(code: string): CalcSpan | null {
  const s = code.trim();
  if (s.endsWith('=')) {
    const expr = s.slice(0, -1).trim();
    return lex(expr) && expr ? { expr, show: true } : null;
  }
  const m = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(s);
  if (m && lex(m[2])) {
    const t = lex(m[2])!;
    // plain `x = 5` defines silently; `total = a * b` defines and shows
    return { name: m[1], expr: m[2], show: !(t.length === 1 || (t.length === 2 && t[0].v === '-')) };
  }
  return null;
}

export class CalcScope {
  private defs = new Map<string, string>();
  private cache = new Map<string, number>();
  add(name: string, expr: string) {
    this.defs.set(name, expr);
  }
  get size() {
    return this.defs.size;
  }
  value(name: string, stack: Set<string> = new Set()): number {
    if (this.cache.has(name)) return this.cache.get(name)!;
    const e = this.defs.get(name);
    if (e === undefined || stack.has(name)) return NaN;
    stack.add(name);
    const toks = lex(e);
    let v = NaN;
    try {
      v = toks ? evaluate(toks, (n) => this.value(n, stack)) : NaN;
    } catch {
      v = NaN;
    }
    stack.delete(name);
    this.cache.set(name, v);
    return v;
  }
  eval(expr: string): number | null {
    const toks = lex(expr);
    if (!toks) return null;
    try {
      return evaluate(toks, (n) => this.value(n));
    } catch {
      return null;
    }
  }
}

export function formatCalc(v: number | null, scopeSize: number): string | null {
  if (v === null) return null;
  if (Number.isNaN(v)) return scopeSize ? 'NaN' : null;
  if (!Number.isFinite(v)) return 'NaN';
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

export function buildScope(texts: string[]): CalcScope {
  const scope = new CalcScope();
  for (const t of texts) {
    const re = /`([^`]+)`/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) {
      const c = parseCalc(m[1]);
      if (c?.name) scope.add(c.name, c.expr);
    }
  }
  return scope;
}
