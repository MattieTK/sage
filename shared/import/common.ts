// What every importer shares: the plan an import resolves to (Sage-shaped, nothing written yet),
// writing a plan through the Workspace API, and the report of what didn't map.
//
//   read<Source>(entries) → plan<Source>(ws, …) → ImportPlan → applyImport(ws, plan) → ImportReport
//
// Re-importing is idempotent for every source: each importer derives deterministic ids (a prefix per
// source plus a guid, a path or a hash of a position), unchanged values are not written again, and
// blocks an earlier import created that disappeared from a page are removed. Blocks added in Sage
// are left alone.
import type { BlockType, Choice, Field, ID, Page, TaskStatus, View } from '../types';
import type { Workspace } from '../workspace';
import { placed } from '../order';
import { isZip, readZip } from './zip';

export type ImportSource = 'thymer' | 'logseq' | 'obsidian';

export interface ImportIssue {
  level: 'info' | 'warn';
  code: string;
  message: string;
  where?: string;
}

export interface ExportEntry {
  path: string;
  data: Uint8Array | string;
  /** the file's modification time (ms), when the ZIP or the folder says */
  modified?: number;
}

// ---------------------------------------------------------------- the plan

export interface PlanBlock {
  id: ID;
  type: BlockType;
  text: string;
  level?: number | null;
  status?: TaskStatus | null;
  lang?: string | null;
  /** final URL, or `import-file:<path>` until the attachment is uploaded */
  url?: string | null;
  /** folded (written when the block is created; folding later in Sage wins) */
  collapsed?: boolean;
  /** journal days (ISO dates) the task is scheduled on */
  scheduled?: string[];
  /** stretches in progress, [start, end] in ms */
  timeLog?: [number, number | null][];
  /** when the task was done or canceled (ms) */
  closedAt?: number;
  children: PlanBlock[];
}

export interface PlanCollection {
  id: ID;
  /** true when this maps onto Sage's journal collection */
  journal: boolean;
  name: string;
  icon: string;
  description: string | null;
  itemName: string | null;
  fields: Field[];
  views: View[];
  related: string | null;
  sidebar: { display: 'list' | 'subpages'; sortFieldId?: string; sortDir?: 'asc' | 'desc' } | null;
  /** where it came from in the export (a folder) */
  source: string;
}

export interface PlanPage {
  id: ID;
  /** the source's identity for the page: a guid, or a path */
  key: string;
  path: string;
  collectionId: ID;
  title: string;
  icon: string | null;
  banner: string | null;
  parentId: ID | null;
  props: Record<string, unknown>;
  journalDate: string | null;
  journalUser: string | null;
  createdAt?: number;
  updatedAt?: number;
  blocks: PlanBlock[];
}

export interface ImportSummary {
  collections: number;
  pages: number;
  journalPages: number;
  lines: number;
  tasks: number;
  links: number;
  files: number;
}

export interface ImportPlan {
  source: ImportSource;
  /** the name of what was read: a Thymer workspace, a Logseq graph, an Obsidian vault */
  workspace: string;
  collections: PlanCollection[];
  pages: PlanPage[];
  /** attachments the plan references, by path */
  files: Map<string, Uint8Array>;
  issues: ImportIssue[];
  summary: ImportSummary;
  /** the id prefix of the blocks this source creates, so a re-import can remove the ones that went away */
  blockPrefix: string;
}

/** stands in for an attachment's URL until it is uploaded */
export const FILE_URL = 'import-file:';

// ---------------------------------------------------------------- reading

/** A ZIP (bytes) or a list of files (a folder) as entries. */
export async function readEntries(input: Uint8Array | ExportEntry[], notZip: string): Promise<ExportEntry[]> {
  if (!(input instanceof Uint8Array)) return input;
  if (!isZip(input)) throw new Error(notZip);
  return readZip(input);
}

/** paths with forward slashes, without a leading ./, and without the files a system or app keeps beside them */
export function cleanEntries(entries: ExportEntry[], keepDot: (path: string) => boolean = () => false): ExportEntry[] {
  return entries
    .map((e) => ({ ...e, path: e.path.replace(/\\/g, '/').replace(/^\.?\//, '') }))
    .filter((e) => {
      const parts = e.path.split('/');
      if (parts.some((s) => s === '__MACOSX' || s === 'node_modules')) return false;
      if (parts[parts.length - 1] === '.DS_Store') return false;
      return !parts.some((s) => s.startsWith('.')) || keepDot(e.path);
    });
}

const td = new TextDecoder();
export const asText = (d: Uint8Array | string) => (typeof d === 'string' ? d : td.decode(d)).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
export const asBytes = (d: Uint8Array | string) => (typeof d === 'string' ? new TextEncoder().encode(d) : d);

export function parentDir(p: string) {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

export function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export type FrontValue = string | string[];

/** YAML frontmatter, the subset notes use: `key: value`, quoted strings, `[a, "b"]` and `  - item` lists. */
export function parseFrontmatter(lines: string[]): { entries: [string, FrontValue][]; end: number } {
  const entries: [string, FrontValue][] = [];
  if (lines[0]?.trim() !== '---') return { entries, end: 0 };
  let i = 1;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '---') return { entries, end: i + 1 };
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const m = /^(?:"((?:[^"\\]|\\.)*)"|([^:]+?))\s*:(?:\s+(.*)|$)/.exec(line);
    if (!m) continue;
    const key = m[1] !== undefined ? unquote('"' + m[1] + '"') : m[2].trim();
    const rest = (m[3] ?? '').trim();
    if (!rest) {
      const items: string[] = [];
      while (i + 1 < lines.length && /^\s*-(?:\s|$)/.test(lines[i + 1])) items.push(unquote(lines[++i].replace(/^\s*-\s*/, '').trim()));
      entries.push([key, items.length ? items.filter((x) => x !== '') : '']);
    } else if (/^[|>][+-]?$/.test(rest)) {
      // a block scalar: the indented lines that follow
      const body: string[] = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || !lines[i + 1].trim())) body.push(lines[++i].trim());
      entries.push([key, body.join(rest.startsWith('|') ? '\n' : ' ').trim()]);
    } else if (rest.startsWith('[') && rest.endsWith(']') && !/^\[[^\]]*\]\(/.test(rest) && !/^\[\[.*\]\]$/.test(rest)) entries.push([key, splitFlow(rest.slice(1, -1))]);
    else entries.push([key, unquote(rest)]);
  }
  return { entries: [], end: 0 }; // unterminated: not frontmatter
}

function unquote(s: string): string {
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"'))
    return s.slice(1, -1).replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

function splitFlow(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q && c === '\\' && i + 1 < s.length) {
      cur += c + s[++i];
      continue;
    }
    if (c === '"') q = !q;
    if (!q && c === '[') depth++;
    if (!q && c === ']') depth--;
    if (c === ',' && !q && depth <= 0) {
      out.push(unquote(cur.trim()));
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(unquote(cur.trim()));
  return out.filter((x) => x !== '');
}

// ---------------------------------------------------------------- planning helpers

/**
 * Text that was plain in the source must stay plain in Sage: escape what Sage would otherwise read
 * as a mention or date (`@x`), a block reference (`((id))`) or a macro (`{{…}}`).
 */
export function escapePlain(s: string, before: string): string {
  if (!s) return s;
  return s.replace(/@(?=[A-Za-z0-9])|\(\((?=[A-Za-z0-9_-]{4,}\)\))|\{\{/g, (m, offset: number) => {
    if (m === '@') {
      const prev = offset > 0 ? s[offset - 1] : before.slice(-1) || ' ';
      return /[\s([{"'>]/.test(prev) ? '\\@' : m;
    }
    return '\\' + m;
  });
}

/** Sage reads @dates and @mentions only after a space or a bracket */
export const chipSeparator = (out: string) => (out && !/[\s([{"'>]$/.test(out) ? ' ' : '');

export interface TitleClaim {
  title: string;
  collectionName: string;
  where: string;
}

/**
 * Sage links pages by title, so give every imported page a title no other page has: that way a
 * [[link]] always reaches the page the source pointed at. `claims` go in priority order (the first
 * keeps its title); `planIds` are the pages this import writes, whose current titles don't count.
 */
export function claimTitles(ws: Workspace, claims: TitleClaim[], planIds: Set<ID>, info: (code: string, message: string, where?: string) => void) {
  const claimed = new Set<string>();
  for (const pg of ws.store.livePages()) if (!planIds.has(pg.id) && !pg.journalDate) claimed.add(pg.title.trim().toLowerCase());
  for (const c of claims) {
    const base = c.title.trim() || 'Untitled';
    let t = base;
    for (let n = 1; claimed.has(t.toLowerCase()); n++) t = `${base} (${c.collectionName}${n > 1 ? ' ' + n : ''})`;
    if (t !== c.title) info('title-renamed', `“${c.title}” became “${t}” so links to it stay unambiguous`, c.where);
    c.title = t;
    claimed.add(t.toLowerCase());
  }
}

// Thymer's ENUM_COLORS (0 red … 14 yellow) as the light pastels Sage stores for choices
export const COLORS = ['#f8dcd8', '#fbe7cf', '#dcf0e1', '#d6f0f3', '#dde8f8', '#ebdff8', '#f9dcec', '#f4dcf7', '#fadde3', '#ebe8e4', '#d4efe9', '#d9edf9', '#e1e1f8', '#e9e9eb', '#fbf1c7'];

/** a property's values as they came: one string, or a list */
export type RawValues = string[];

export interface InferredField {
  field: Field;
  /** a raw value (one item of a list) → what Sage stores, or null to drop it */
  value: (v: string) => unknown;
}

/**
 * The properties notes carry (Logseq `key:: value`, Obsidian frontmatter) aren't typed, so pick a
 * type every value fits: numbers, yes/no, dates, links to pages, tags, or text.
 */
export function inferField(id: string, label: string, values: RawValues[], opts: {
  /** a page link (`[[Title]]`) → the planned page's id, when it's in the import */
  page: (title: string) => ID | undefined;
  /** a date written as the source writes journal days → ISO */
  date?: (s: string) => string | null;
  tags?: boolean;
}): InferredField {
  const all = values.flat().map((v) => v.trim()).filter(Boolean);
  const many = values.some((v) => v.length > 1);
  const field: Field = { id, label, type: 'text' };
  const refsOf = (v: string) => {
    const out: string[] = [];
    const rest = v.replace(/#\[\[([^\]]+)\]\]|\[\[([^\]]+)\]\]|#([^\s,#]+)/g, (_m, a?: string, b?: string, c?: string) => (out.push((a ?? b ?? c)!.split('|')[0].trim()), ''));
    return rest.replace(/[\s,]+/g, '') ? null : out;
  };
  const iso = (v: string) => {
    const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(v);
    if (m) return m[1] + (m[2] ? 'T' + m[2] : '');
    const link = /^\[\[(.+)\]\]$/.exec(v);
    return opts.date?.(link ? link[1] : v) ?? null;
  };
  if (opts.tags) {
    field.type = 'tag';
    field.many = true;
    field.icon = 'ti-tag';
    return { field, value: (v) => v.replace(/^#/, '').replace(/^\[\[|\]\]$/g, '').trim() || null };
  }
  if (all.length && all.every((v) => /^-?\d+(?:\.\d+)?$/.test(v))) {
    field.type = 'number';
    return { field, value: (v) => (Number.isFinite(Number(v)) ? Number(v) : null) };
  }
  if (all.length && all.every((v) => /^(?:true|false)$/i.test(v))) {
    field.type = 'checkbox';
    return { field, value: (v) => /^true$/i.test(v) };
  }
  if (all.length && all.every((v) => iso(v))) {
    field.type = 'datetime';
    return { field, value: iso };
  }
  const refs = all.map(refsOf);
  if (all.length && refs.every((r) => r && r.length)) {
    const titles = refs.flat() as string[];
    if (titles.every((t) => opts.page(t))) {
      field.type = 'record';
      field.many = many || refs.some((r) => r!.length > 1);
      return { field, value: (v) => opts.page(v.replace(/^#?\[\[|\]\]$|^#/g, '').split('|')[0].trim()) ?? null };
    }
    field.type = 'tag';
    field.many = true;
    return { field, value: (v) => v.replace(/^#?\[\[|\]\]$|^#/g, '').split('|')[0].trim() || null };
  }
  if (many) field.many = true;
  // text holding links ("[[All Platforms]] except [[Web]]"): a text property is plain, so keep the words
  return { field, value: (v) => v.replace(/#?\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, t: string, alias?: string) => alias || t) };
}

/** a list value as its items: Logseq separates some properties with commas, outside of [[links]] */
export function splitCommas(v: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < v.length; i++) {
    if (v.startsWith('[[', i)) depth++;
    if (v.startsWith(']]', i)) depth = Math.max(0, depth - 1);
    if (v[i] === ',' && !depth) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += v[i];
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Read dates written in a configurable format: date-fns tokens (Logseq: `MMM do, yyyy`,
 * `yyyy_MM_dd`) or Moment tokens (Obsidian: `YYYY-MM-DD`, `dddd, MMMM Do YYYY`). Returns an ISO
 * date, or null when the text isn't exactly a date in that format.
 */
export function dateReader(format: string, flavor: 'date-fns' | 'moment'): (s: string) => string | null {
  type Parts = Partial<Record<'y' | 'm' | 'd', number>>;
  const tokens: ((m: string) => Parts)[] = [];
  const month = (s: string) => MONTHS.findIndex((x) => x.toLowerCase().startsWith(s.toLowerCase().slice(0, 3))) + 1;
  // longest first, so MMMM wins over MMM over MM over M
  const T: Record<string, [string, (m: string) => Parts]> =
    flavor === 'moment'
      ? {
          YYYY: ['\\d{4}', (m) => ({ y: +m })],
          YY: ['\\d{2}', (m) => ({ y: 2000 + +m })],
          MMMM: [`(?:${MONTHS.join('|')})`, (m) => ({ m: month(m) })],
          MMM: [`(?:${MONTHS.map((x) => x.slice(0, 3)).join('|')})`, (m) => ({ m: month(m) })],
          MM: ['\\d{2}', (m) => ({ m: +m })],
          M: ['\\d{1,2}', (m) => ({ m: +m })],
          Do: ['\\d{1,2}(?:st|nd|rd|th)', (m) => ({ d: parseInt(m, 10) })],
          DD: ['\\d{2}', (m) => ({ d: +m })],
          D: ['\\d{1,2}', (m) => ({ d: +m })],
          dddd: [`(?:${DAYS.join('|')})`, () => ({})],
          ddd: [`(?:${DAYS.map((x) => x.slice(0, 3)).join('|')})`, () => ({})],
        }
      : {
          yyyy: ['\\d{4}', (m) => ({ y: +m })],
          yy: ['\\d{2}', (m) => ({ y: 2000 + +m })],
          MMMM: [`(?:${MONTHS.join('|')})`, (m) => ({ m: month(m) })],
          MMM: [`(?:${MONTHS.map((x) => x.slice(0, 3)).join('|')})`, (m) => ({ m: month(m) })],
          MM: ['\\d{2}', (m) => ({ m: +m })],
          M: ['\\d{1,2}', (m) => ({ m: +m })],
          do: ['\\d{1,2}(?:st|nd|rd|th)', (m) => ({ d: parseInt(m, 10) })],
          dd: ['\\d{2}', (m) => ({ d: +m })],
          d: ['\\d{1,2}', (m) => ({ d: +m })],
          EEEE: [`(?:${DAYS.join('|')})`, () => ({})],
          EEE: [`(?:${DAYS.map((x) => x.slice(0, 3)).join('|')})`, () => ({})],
          E: [`(?:${DAYS.map((x) => x.slice(0, 3)).join('|')})`, () => ({})],
        };
  const keys = Object.keys(T).sort((a, b) => b.length - a.length);
  let re = '';
  for (let i = 0; i < format.length; ) {
    // literal text: 'quoted' (date-fns) or [bracketed] (Moment)
    const lit = flavor === 'moment' ? /^\[([^\]]*)\]/.exec(format.slice(i)) : /^'([^']*)'/.exec(format.slice(i));
    if (lit) {
      re += escapeRe(lit[1]);
      i += lit[0].length;
      continue;
    }
    const k = keys.find((x) => format.startsWith(x, i));
    if (k) {
      re += `(${T[k][0]})`;
      tokens.push(T[k][1]);
      i += k.length;
      continue;
    }
    re += escapeRe(format[i]);
    i++;
  }
  const full = new RegExp(`^${re}$`, 'i');
  return (s: string) => {
    const m = full.exec(s.trim());
    if (!m) return null;
    const parts: Parts = {};
    tokens.forEach((read, i) => Object.assign(parts, read(m[i + 1])));
    const { y, m: mo, d } = parts;
    if (!y || !mo || !d || mo > 12 || d > 31) return null;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export { hash } from '../hash';

export function countBlocks(bs: PlanBlock[]): number {
  let n = 0;
  for (const b of bs) n += 1 + countBlocks(b.children);
  return n;
}

export function summarize(collections: PlanCollection[], pages: PlanPage[], links: number, files: number): ImportSummary {
  let lines = 0;
  let tasks = 0;
  const walk = (bs: PlanBlock[]) => {
    for (const b of bs) {
      lines++;
      if (b.type === 'task') tasks++;
      walk(b.children);
    }
  };
  for (const p of pages) walk(p.blocks);
  return {
    collections: collections.length,
    pages: pages.filter((p) => !p.journalDate).length,
    journalPages: pages.filter((p) => p.journalDate).length,
    lines,
    tasks,
    links,
    files,
  };
}

export const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp|heic)$/i;

export function mimeType(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return (
    {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      svg: 'image/svg+xml',
      avif: 'image/avif',
      bmp: 'image/bmp',
      heic: 'image/heic',
      pdf: 'application/pdf',
      txt: 'text/plain',
      csv: 'text/csv',
      json: 'application/json',
      zip: 'application/zip',
      md: 'text/markdown',
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      wav: 'audio/wav',
      mp4: 'video/mp4',
      mov: 'video/quicktime',
      webm: 'video/webm',
    } as Record<string, string>
  )[ext] ?? 'application/octet-stream';
}

// ---------------------------------------------------------------- applying the plan

export interface ApplyOptions {
  /** upload an attachment and return its URL (the app's /files endpoint, or a data: URL offline) */
  uploadFile?: (file: { name: string; type: string; data: Uint8Array }) => Promise<string>;
  onProgress?: (p: { phase: string; done: number; total: number }) => void;
  /** blocks per transaction (default 2000) */
  batchSize?: number;
}

export interface ImportReport {
  summary: ImportSummary;
  collections: { created: number; updated: number };
  pages: { created: number; updated: number; unchanged: number };
  blocks: { created: number; updated: number; removed: number };
  files: { uploaded: number; reused: number; notUploaded: number };
  issues: ImportIssue[];
}

export async function applyImport(ws: Workspace, plan: ImportPlan, opts: ApplyOptions = {}): Promise<ImportReport> {
  if (ws.readOnly) throw new Error('You have read-only access to this workspace');
  const store = ws.store;
  const issues = [...plan.issues];
  const report: ImportReport = {
    summary: plan.summary,
    collections: { created: 0, updated: 0 },
    pages: { created: 0, updated: 0, unchanged: 0 },
    blocks: { created: 0, updated: 0, removed: 0 },
    files: { uploaded: 0, reused: 0, notUploaded: 0 },
    issues,
  };
  const progress = (phase: string, done: number, total: number) => opts.onProgress?.({ phase, done, total });
  const stamp = () => ({ createdAt: Date.now(), updatedAt: Date.now(), createdBy: ws.actor.id, updatedBy: ws.actor.id });

  // 1. collections, in one transaction
  progress('Collections', 0, plan.collections.length);
  const journalIdMap = new Map<string, string>();
  ws.transact(() => {
    // a new collection goes to the top of the sidebar, so create them last-first to keep the source's order
    for (const pc of [...plan.collections].reverse()) {
      let c = store.collections.get(pc.id);
      if (pc.journal && !c) {
        c = store.journalCollection();
        if (c) journalIdMap.set(pc.id, c.id);
      }
      if (!c) {
        ws.createCollection({
          id: pc.id,
          name: pc.name,
          icon: pc.icon,
          description: pc.description,
          itemName: pc.itemName,
          kind: pc.journal ? 'journal' : 'normal',
          fields: pc.fields,
          // the same default view Workspace.journal() gives a new journal collection
          views: pc.journal ? [{ id: 'v_list', label: 'Days', type: 'list', sortFieldId: 'created', sortDir: 'desc' }] : pc.views.length ? pc.views : undefined,
          sidebar: pc.journal ? { display: 'none' } : pc.sidebar,
          related: pc.related,
        });
        report.collections.created++;
        continue;
      }
      // merge: imported fields and views are matched by id; anything added in Sage stays
      const patch: Record<string, unknown> = {};
      const fields = c.fields.map((f) => {
        const inc = pc.fields.find((x) => x.id === f.id);
        if (!inc) return f;
        const choices = inc.choices ? mergeChoices(f.choices ?? [], inc.choices) : f.choices;
        return { ...f, ...inc, ...(choices ? { choices } : {}) };
      });
      for (const f of pc.fields) if (!fields.some((x) => x.id === f.id)) fields.push(f);
      if (!same(fields, c.fields)) patch.fields = fields;
      if (!pc.journal) {
        const views = c.views.map((v) => pc.views.find((x) => x.id === v.id) ?? v);
        for (const v of pc.views) if (!views.some((x) => x.id === v.id)) views.push(v);
        if (!same(views, c.views)) patch.views = views;
        for (const [k, v] of Object.entries({ name: pc.name, icon: pc.icon, description: pc.description, itemName: pc.itemName, related: pc.related }))
          if ((c as unknown as Record<string, unknown>)[k] !== v) patch[k] = v;
      }
      if (c.deleted) patch.deleted = null;
      if (Object.keys(patch).length) {
        ws.updateCollection(c.id, patch);
        report.collections.updated++;
      }
    }
  }, 'import');

  // 2. attachments (reused across imports through a stored path → URL map)
  const filesSetting = `import.${plan.source}.files`;
  const fileUrls = new Map<string, string>();
  const known = { ...(store.setting<Record<string, string>>(filesSetting) ?? {}) };
  let mapChanged = false;
  let n = 0;
  for (const [path, data] of plan.files) {
    progress('Attachments', n++, plan.files.size);
    const key = `${path}|${data.length}`;
    if (known[key]) {
      fileUrls.set(path, known[key]);
      report.files.reused++;
      continue;
    }
    if (!opts.uploadFile) {
      report.files.notUploaded++;
      continue;
    }
    const name = path.split('/').pop()!;
    try {
      const url = await opts.uploadFile({ name, type: mimeType(name), data });
      fileUrls.set(path, url);
      known[key] = url;
      mapChanged = true;
      report.files.uploaded++;
    } catch (e) {
      report.files.notUploaded++;
      issues.push({ level: 'warn', code: 'file-upload', message: `Could not upload ${name}: ${(e as Error).message}`, where: path });
    }
  }
  if (report.files.notUploaded && !opts.uploadFile) issues.push({ level: 'warn', code: 'file-upload', message: `${report.files.notUploaded} attachment(s) were not uploaded (no file storage available)` });
  if (mapChanged) ws.setSetting(filesSetting, known);
  const resolveUrl = (u: string | null | undefined): string | null => {
    if (!u || !u.startsWith(FILE_URL)) return u ?? null;
    return fileUrls.get(u.slice(FILE_URL.length)) ?? null;
  };
  const resolveText = (t: string) =>
    t.includes(FILE_URL) ? t.replace(/\[([^\]]*)\]\(import-file:([^)]*)\)/g, (m, label: string, path: string) => (fileUrls.has(path) ? `[${label}](${fileUrls.get(path)})` : label)) : t;
  const resolveProp = (v: unknown): unknown => (Array.isArray(v) ? v.map(resolveProp).filter((x) => x !== null) : typeof v === 'string' && v.startsWith(FILE_URL) ? resolveUrl(v) : v);

  // 3. pages and their blocks, a batch of pages per transaction
  const batchSize = opts.batchSize ?? 2000;
  const scheduling: [ID, string[]][] = [];
  let i = 0;
  while (i < plan.pages.length) {
    let blocksInBatch = 0;
    const start = i;
    ws.transact(() => {
      while (i < plan.pages.length && (i === start || blocksInBatch < batchSize)) {
        const pp = plan.pages[i++];
        blocksInBatch += countBlocks(pp.blocks) + 1;
        writePage(pp);
      }
    }, 'import');
    progress('Pages', i, plan.pages.length);
    await new Promise((r) => setTimeout(r, 0));
  }

  // 4. tasks scheduled on journal days, once every journal page the import brings exists
  if (scheduling.length)
    ws.transact(() => {
      for (const [id, dates] of scheduling) {
        const cur = store.blocks.get(id)!;
        const want = [...new Set(dates.map((d) => ws.journal(d).id))];
        if (!same(cur.scheduled ?? [], want)) ws.writeRaw('block', id, { scheduled: want.length ? want : null, updatedAt: Date.now(), updatedBy: ws.actor.id });
      }
    }, 'import');
  return report;

  function writePage(pp: PlanPage) {
    let pageId = pp.id;
    let created = false;
    const collectionId = journalIdMap.get(pp.collectionId) ?? pp.collectionId;
    if (pp.journalDate && pp.journalUser) {
      const existed = !!store.journalPage(pp.journalDate, pp.journalUser);
      pageId = ws.journal(pp.journalDate, pp.journalUser).id;
      created = !existed;
    } else if (!store.pages.has(pageId)) {
      ws.createPage({ id: pageId, collectionId, title: pp.title });
      created = true;
    }
    const cur = store.pages.get(pageId)!;
    const props = Object.fromEntries(Object.entries(pp.props).map(([k, v]) => [k, resolveProp(v)]).filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length)));
    // properties set in Sage on fields the export doesn't fill are kept
    const merged = { ...(cur.props ?? {}), ...props };
    const want: Partial<Page> & Record<string, unknown> = {
      collectionId: pp.journalDate ? cur.collectionId : collectionId,
      title: pp.journalDate ? cur.title : pp.title,
      props: merged,
      icon: pp.icon ?? cur.icon ?? null,
      banner: resolveUrl(pp.banner) ?? cur.banner ?? null,
      parentId: pp.parentId ?? cur.parentId ?? null,
      deleted: null,
    };
    const diff: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(want)) if (!same((cur as unknown as Record<string, unknown>)[k] ?? null, v ?? null)) diff[k] = v;

    const blockChanges = writeBlocks(pageId, pp.blocks);
    if (pp.createdAt && cur.createdAt !== pp.createdAt) diff.createdAt = pp.createdAt;
    if (Object.keys(diff).length || blockChanges) {
      diff.updatedAt = pp.updatedAt ?? Date.now();
      diff.updatedBy = ws.actor.id;
    }
    if (Object.keys(diff).length) ws.writeRaw('page', pageId, diff);
    if (created) report.pages.created++;
    else if (Object.keys(diff).length || blockChanges) report.pages.updated++;
    else report.pages.unchanged++;
  }

  /** write a page's blocks; returns the number of blocks created, changed or removed */
  function writeBlocks(pageId: ID, roots: PlanBlock[]): number {
    let changes = 0;
    const keep = new Set<ID>();
    const walk = (bs: PlanBlock[], parentId: ID | null) => {
      // lines already in this order keep their keys, so the ones added in Sage stay where they were put
      const seen = new Set<ID>();
      const keys = placed(bs.map((b) => {
        const held = store.blocks.get(b.id);
        if (!held || held.deleted || held.pageId !== pageId || (held.parentId ?? null) !== parentId || seen.has(b.id)) return null;
        seen.add(b.id);
        return held.order;
      }));
      bs.forEach((b, k) => {
        keep.add(b.id);
        const fields: Record<string, unknown> = {
          pageId,
          parentId,
          order: keys[k],
          text: resolveText(b.text),
          type: b.type,
          level: b.level ?? null,
          status: b.type === 'task' ? (b.status ?? 'todo') : null,
          lang: b.lang ?? null,
          url: resolveUrl(b.url),
        };
        // task times only when the source recorded them, so times Sage recorded since aren't cleared
        if (b.timeLog) fields.timeLog = b.timeLog;
        if (b.closedAt) fields.closedAt = b.closedAt;
        if (b.scheduled) scheduling.push([b.id, b.scheduled]);
        const cur = store.blocks.get(b.id);
        if (!cur) {
          ws.writeRaw('block', b.id, { collapsed: b.collapsed || null, props: null, scheduled: null, deleted: null, ...fields, ...stamp() });
          report.blocks.created++;
          changes++;
        } else {
          const diff: Record<string, unknown> = {};
          for (const [f, v] of Object.entries(fields)) if (!same((cur as unknown as Record<string, unknown>)[f] ?? null, v)) diff[f] = v;
          if (cur.deleted) diff.deleted = null;
          if (Object.keys(diff).length) {
            ws.writeRaw('block', b.id, { ...diff, updatedAt: Date.now(), updatedBy: ws.actor.id });
            report.blocks.updated++;
            changes++;
          }
        }
        walk(b.children, b.id);
      });
    };
    walk(roots, null);
    // blocks an earlier import created that are no longer in the export
    for (const b of store.blocksOfPage(pageId))
      if (b.id.startsWith(plan.blockPrefix) && !keep.has(b.id)) {
        ws.writeRaw('block', b.id, { deleted: true, updatedAt: Date.now(), updatedBy: ws.actor.id });
        report.blocks.removed++;
        changes++;
      }
    return changes;
  }
}

function mergeChoices(cur: Choice[], inc: Choice[]): Choice[] {
  const out = cur.map((c) => inc.find((x) => x.id === c.id) ?? c);
  for (const c of inc) if (!out.some((x) => x.id === c.id)) out.push(c);
  return out;
}

export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ---------------------------------------------------------------- report helpers

export interface IssueGroup {
  code: string;
  level: 'info' | 'warn';
  title: string;
  count: number;
  examples: { message: string; where?: string }[];
}

const TITLES: Record<string, string> = {
  // Thymer
  'plugin-code': 'Collection plugin code not installed',
  'plugin-css': 'Collection CSS not applied',
  'plugin-config': 'Plugin settings not imported',
  'field-type': 'Property types Sage doesn’t have',
  'field-computed': 'Computed properties (plugin code)',
  'field-archived': 'Archived properties skipped',
  'field-banner': 'Banner properties became images',
  'number-format': 'Currency codes',
  'view-type': 'Views Sage doesn’t have',
  'view-hidden': 'Hidden views skipped',
  'view-link': 'Links to collection views',
  columns: 'Columns and plain blocks flattened',
  banner: 'ASCII banners became headings',
  'icon-inline': 'Inline icons left out',
  underline: 'Underline became plain text',
  'mention-unmatched': 'Mentions of people who aren’t members here',
  'user-unmatched': 'People properties without a matching member',
  'journal-other': 'Other members’ journals',
  'builtin-image': 'Thymer’s built-in banner images',
  'carried-over': 'Carried-over properties',
  'choice-added': 'Choice options added',
  'multi-value': 'Several values in a single-value property',
  // Logseq and Obsidian
  query: 'Queries Sage couldn’t translate',
  'query-translated': 'Queries translated to Sage’s query language',
  'plugin-query': 'Plugin queries kept as code',
  priority: 'Task priorities',
  repeat: 'Repeating tasks',
  'block-props': 'Block properties kept as text',
  'prop-links': 'Links in text properties',
  'page-icon': 'Page icons',
  alias: 'Page aliases',
  macro: 'Macros Sage doesn’t have',
  'heading-link': 'Links to headings',
  'link-label': 'Labels on block references',
  table: 'Tables became text',
  math: 'Maths kept as code',
  comment: 'Comments left out',
  folder: 'Folders became pages',
  'not-imported': 'Files that weren’t imported',
  'org-mode': 'Org-mode pages',
  'app-css': 'Custom CSS not applied',
  callout: 'Callout types',
  // every source
  'date-range': 'Date ranges',
  media: 'Embedded media became links',
  'ref-missing': 'References to lines not in the export',
  'link-missing': 'Links to pages not in the export',
  'file-missing': 'Attachments missing from the export',
  'file-upload': 'Attachments not uploaded',
  'title-renamed': 'Pages renamed to keep links unambiguous',
  'collection-name': 'Collections with a name already in use',
  value: 'Values that didn’t fit their property',
  parse: 'Files that couldn’t be read fully',
};

export function groupIssues(issues: ImportIssue[], examples = 3): IssueGroup[] {
  const groups = new Map<string, IssueGroup>();
  for (const i of issues) {
    let g = groups.get(i.code);
    if (!g) groups.set(i.code, (g = { code: i.code, level: i.level, title: TITLES[i.code] ?? i.code, count: 0, examples: [] }));
    g.count++;
    if (i.level === 'warn') g.level = 'warn';
    if (g.examples.length < examples && !g.examples.some((e) => e.message === i.message && e.where === i.where)) g.examples.push({ message: i.message, where: i.where });
  }
  return [...groups.values()].sort((a, b) => Number(b.level === 'warn') - Number(a.level === 'warn') || b.count - a.count);
}
