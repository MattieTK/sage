// What the Logseq and Obsidian importers share: both read a folder of Markdown notes whose pages
// are linked by name, with attachments beside them and untyped properties on the pages.
import type { Field, ID, TaskStatus } from '../types';
import { FILE_URL, IMAGE_EXT, baseName, inferField, safeDecode, type ImportIssue, type PlanBlock, type PlanCollection, type RawValues } from './common';
import type { DocNode } from './document';
import { mapTable } from '../rich';

export type Report = (code: string, message: string, where?: string) => void;

export interface Reporter {
  issues: ImportIssue[];
  warn: Report;
  info: Report;
}

export function reporter(): Reporter {
  const issues: ImportIssue[] = [];
  return {
    issues,
    warn: (code, message, where) => issues.push({ level: 'warn', code, message, where }),
    info: (code, message, where) => issues.push({ level: 'info', code, message, where }),
  };
}

// ---------------------------------------------------------------- attachments

/** Attachments by path, and by name for the apps that link them by name alone. */
export class Attachments {
  readonly used = new Map<string, Uint8Array>();
  private byName = new Map<string, string[]>();
  private byLower = new Map<string, string>();
  constructor(readonly files: Map<string, Uint8Array>) {
    for (const p of files.keys()) {
      const n = baseName(p).toLowerCase();
      this.byName.set(n, [...(this.byName.get(n) ?? []), p]);
      this.byLower.set(p.toLowerCase(), p);
    }
  }

  /** the attachment a link means: a path relative to the note, from the root, or (Obsidian) a bare name */
  find(target: string, fromDir: string, byName = false): string | undefined {
    const t = safeDecode(target.split(/[?#]/)[0]).replace(/^<|>$/g, '');
    for (const cand of [join(fromDir, t), join('', t)]) {
      const hit = this.byLower.get(cand.toLowerCase());
      if (hit) return hit;
    }
    if (byName) {
      const hits = this.byName.get(baseName(t).toLowerCase());
      // several files share the name: take the one whose path ends like the link, then the shortest
      if (hits?.length) return hits.find((h) => h.toLowerCase().endsWith(t.toLowerCase())) ?? [...hits].sort((a, b) => a.length - b.length)[0];
    }
    return undefined;
  }

  /** the placeholder URL a found attachment is written with until it's uploaded */
  url(path: string): string {
    this.used.set(path, this.files.get(path)!);
    return FILE_URL + path;
  }
}

/** resolve a relative path against a folder, without leaving the root */
export function join(dir: string, rel: string): string {
  const parts = (rel.startsWith('/') ? rel.slice(1) : (dir ? dir + '/' : '') + rel).split('/');
  const out: string[] = [];
  for (const s of parts) {
    if (s === '..') out.pop();
    else if (s && s !== '.') out.push(s);
  }
  return out.join('/');
}

export const isImage = (p: string) => IMAGE_EXT.test(p);

// ---------------------------------------------------------------- document nodes → blocks

export interface BlockContext {
  /** the id of the next block (an anchor, when the node has one, keeps its id across re-imports) */
  id: (node: DocNode) => ID;
  /** convert a line's text from the source's dialect into Sage's */
  text: (src: string, line: number) => string;
  /** a block that is only an image or an attachment becomes an image or file block */
  embed?: (src: string, line: number) => Partial<PlanBlock> | null;
  status: (marker: string, line: number) => TaskStatus;
  /** a task's text may carry more than text (the Tasks plugin's dates and priorities) */
  task?: (text: string, status: TaskStatus, line: number) => Partial<PlanBlock>;
  where: (line: number) => string;
  info: Report;
}

const CALLOUTS: Record<string, 'note' | 'warning' | 'quote'> = {
  note: 'note',
  info: 'note',
  tip: 'note',
  hint: 'note',
  important: 'note',
  abstract: 'note',
  summary: 'note',
  tldr: 'note',
  todo: 'note',
  success: 'note',
  check: 'note',
  done: 'note',
  question: 'note',
  help: 'note',
  faq: 'note',
  example: 'note',
  pinned: 'note',
  warning: 'warning',
  caution: 'warning',
  attention: 'warning',
  danger: 'warning',
  error: 'warning',
  bug: 'warning',
  failure: 'warning',
  fail: 'warning',
  missing: 'warning',
  quote: 'quote',
  cite: 'quote',
};

export function docToBlocks(nodes: DocNode[], ctx: BlockContext): PlanBlock[] {
  return nodes.flatMap((n) => one(n));

  function one(n: DocNode): PlanBlock[] {
    const w = ctx.where(n.line);
    const mk = (type: PlanBlock['type'], text: string, extra: Partial<PlanBlock> = {}): PlanBlock[] => [{ id: ctx.id(n), type, text, ...extra, children: docToBlocks(n.children, ctx) }];
    switch (n.kind) {
      case 'heading':
        return mk('heading', ctx.text(n.text, n.line), { level: n.level ?? 1 });
      case 'task': {
        const status = ctx.status(n.marker ?? ' ', n.line);
        const t = ctx.task?.(n.text, status, n.line);
        return mk('task', t?.text ?? ctx.text(n.text, n.line), { status, ...t });
      }
      case 'numbered':
        return mk('numbered', ctx.text(n.text, n.line));
      case 'quote':
        return mk('quote', ctx.text(n.text, n.line));
      case 'callout': {
        const style = CALLOUTS[n.lang ?? 'note'];
        if (!style || (n.lang !== style && n.lang !== 'info')) ctx.info('callout', `“${n.lang}” callouts became ${style === 'warning' ? 'warnings' : style === 'quote' ? 'quotes' : 'notes'}`, w);
        // an untitled callout reads its first line as its text, as Sage's callouts do
        const lead = !n.text.trim() && n.children[0]?.kind === 'text' && !n.children[0].children.length ? n.children[0] : null;
        const node = lead ? { ...n, text: lead.text, children: n.children.slice(1) } : n;
        if (style === 'quote') return [{ id: ctx.id(n), type: 'quote', text: ctx.text(node.text, n.line), children: docToBlocks(node.children, ctx) }];
        return [{ id: ctx.id(n), type: 'callout', text: ctx.text(node.text, n.line), lang: style ?? 'note', children: docToBlocks(node.children, ctx) }];
      }
      case 'code':
        return mk('code', n.text, { lang: n.lang ?? null });
      case 'math':
        ctx.info('math', 'Maths became a code block (Sage doesn’t typeset it)', w);
        return mk('code', n.text, { lang: 'latex' });
      case 'table':
        // a line of text the page draws as a table (shared/rich.ts)
        return mk('text', mapTable(n.text, (cell) => ctx.text(cell, n.line)));
      case 'divider':
        return mk('divider', '');
      case 'text': {
        const h = /^(#{1,6})\s+(.*)$/s.exec(n.text);
        if (h) return mk('heading', ctx.text(h[2], n.line), { level: h[1].length });
        if (!ctx.embed) return mk('text', ctx.text(n.text, n.line));
        // a line that is only an image or an attachment is a block of its own, as the source shows it
        const id = ctx.id(n);
        const out: PlanBlock[] = [];
        let run: string[] = [];
        const push = (b: Omit<PlanBlock, 'id' | 'children'>) => out.push({ ...b, id: out.length ? `${id}_${out.length + 1}` : id, children: [] });
        const flush = () => {
          if (run.length) push({ type: 'text', text: ctx.text(run.join('\n'), n.line) });
          run = [];
        };
        for (const l of n.text.split('\n')) {
          const e = l.trim() ? ctx.embed(l.trim(), n.line) : null;
          if (!e) {
            run.push(l);
            continue;
          }
          flush();
          push({ type: e.type ?? 'text', text: e.text ?? '', ...e });
        }
        flush();
        if (!out.length) push({ type: 'text', text: '' });
        out[out.length - 1].children = docToBlocks(n.children, ctx);
        return out;
      }
    }
  }
}

// ---------------------------------------------------------------- properties

export interface PropPage {
  /** property key → its values (a list has several) */
  props: Map<string, RawValues>;
}

/**
 * The fields of a collection from the properties its pages carry, and each page's values in Sage's
 * shape. Field ids are stable across imports (`<prefix>` + the key), so re-importing merges.
 */
export function planFields(
  coll: PlanCollection,
  pages: PropPage[],
  opts: { prefix: string; page: (title: string) => ID | undefined; date?: (s: string) => string | null; tags: (key: string) => boolean; label?: (key: string) => string; info?: Report },
): Map<PropPage, Record<string, unknown>> {
  const keys = new Map<string, RawValues[]>(); // lower-case key → values on each page
  const labels = new Map<string, string>();
  for (const p of pages)
    for (const [k, v] of p.props) {
      const lk = k.toLowerCase();
      if (!keys.has(lk)) (keys.set(lk, []), labels.set(lk, k));
      keys.get(lk)!.push(v);
    }
  const fields = new Map<string, ReturnType<typeof inferField>>();
  for (const [lk, values] of keys) {
    const id = opts.prefix + lk.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const label = opts.label?.(labels.get(lk)!) ?? humanize(labels.get(lk)!);
    const f = inferField(id, label, values, { page: opts.page, date: opts.date, tags: opts.tags(lk) });
    if (f.field.type === 'text' && values.flat().some((v) => v.includes('[['))) opts.info?.('prop-links', `Links in “${label}” became plain text (a text property can’t hold links)`, coll.name);
    fields.set(lk, f);
    coll.fields.push(f.field);
  }
  const out = new Map<PropPage, Record<string, unknown>>();
  for (const p of pages) {
    const props: Record<string, unknown> = {};
    for (const [k, v] of p.props) {
      const f = fields.get(k.toLowerCase())!;
      const vals = v.map((x) => f.value(x.trim())).filter((x) => x !== null && x !== undefined && x !== '');
      if (vals.length) props[f.field.id] = f.field.many ? vals : vals[0];
    }
    out.set(p, props);
  }
  // a table shows every property
  const table = coll.views.find((v) => v.type === 'table');
  if (table) table.fieldIds = coll.fields.map((f: Field) => f.id);
  return out;
}

/** the views a notes collection starts with: a list by last change, and a table of its properties */
export function notesViews(prefix: string) {
  return [
    { id: prefix + 'list', label: 'List', type: 'list' as const, sortFieldId: 'modified', sortDir: 'desc' as const, showPreviews: true },
    { id: prefix + 'table', label: 'Table', type: 'table' as const, fieldIds: [] as string[], sortFieldId: 'title', sortDir: 'asc' as const },
  ];
}

/** `due-date` → `Due date`: keys written in lower case read as labels; keys with capitals stay as written */
export const humanize = (key: string) => (/^[a-z0-9_-]+$/.test(key) ? key.charAt(0).toUpperCase() + key.slice(1).replace(/[-_]+/g, ' ') : key);

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** alt text that only repeats a file name (Logseq and Obsidian write one on every pasted image) isn't a caption */
export const caption = (alt: string | undefined) => (alt && !/\.[a-z0-9]{2,5}$/i.test(alt.trim()) ? alt.trim() : '');

export const looksLikeImage = (target: string) => isImage(target.split(/[?#]/)[0]);
