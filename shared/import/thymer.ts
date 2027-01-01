// Thymer → Sage import engine. Pure and isomorphic: runs in the browser, a Worker or Node.
//
// Input is Thymer's "Markdown Export" (Settings → Export → Markdown Export → Download ZIP), or a
// Markdown Mirror folder, which has the same layout:
//
//   <Workspace>/<Collection>/<Page title>.md       one file per page, YAML frontmatter + Thymer-flavoured Markdown
//   <Workspace>/<Collection>/_plugin.json          the collection's configuration (fields, choices, views)
//   <Workspace>/<Collection>/_plugin.js|.css       the collection plugin's code and CSS
//   <Workspace>/Journal/YYYY-MM-DD[-Member].md     journal days (guid S-<collection>-<user>-0-<YYYYMMDD>)
//   <Workspace>/files/<name>                       attachments, linked as ../files/<name>
//
// The format is documented by Thymer's own serializer ("Thymer Markdown Format" in the app):
// 4-space outline indentation, `- [x]` tasks with flags ([>] [|] [$] [!] [?] [^] [*] [x] [c]),
// `{#GUID type=… k=v}` line trailers, `@[label]{user=GUID}` mentions, `@[label]{date=YYYY-MM-DD[THH:MM][..end]}`
// dates, `[Title](../Collection/Title.md)` page links, `[](^GUID)` line references, `![](^GUID)`
// transclusions, `[label](buttonref:GUID#view=V)` link buttons, `{{query:…}}` live queries,
// ``` code fences and `::: note|warning|quote|row` blocks.
//
// The import has two steps so the UI can preview it:
//   parseThymerExport(entries)       → ThymerExport (structure only)
//   planThymerImport(ws, export)     → ImportPlan (Sage-shaped, resolved; nothing written yet)
//   applyImport(ws, plan, …)         → ImportReport (writes through the Workspace API; common.ts)
//
// Every Thymer object gets a deterministic Sage id (tmrc_/tmrp_/tmrb_ + the Thymer guid, or a hash
// of its position when the export has no guid for it), so re-importing updates in place.
import type { BlockType, Field, FieldType, ID, Member, TaskStatus, View } from '../types';
import type { Workspace } from '../workspace';
import type { ZipEntry } from './zip';
import {
  applyImport,
  asBytes,
  asText,
  claimTitles,
  COLORS,
  escapePlain,
  FILE_URL,
  hash,
  parentDir,
  parseFrontmatter,
  readEntries,
  safeDecode,
  type ApplyOptions,
  type ExportEntry,
  type FrontValue,
  type ImportIssue,
  type ImportPlan,
  type ImportReport,
  type ImportSummary,
  type PlanBlock,
  type PlanCollection,
  type PlanPage,
} from './common';

export { groupIssues, parseFrontmatter, hash, type ExportEntry, type ImportIssue, type IssueGroup, type FrontValue, type PlanBlock, type PlanCollection, type PlanPage } from './common';
/** the names this module had before the other importers shared its plan */
export type ThymerImportPlan = ImportPlan;
export type ThymerImportReport = ImportReport;
export type ThymerImportSummary = ImportSummary;
export const applyThymerImport = applyImport;

// ---------------------------------------------------------------- the export, as Thymer writes it

export interface ThymerChoiceConfig {
  id: string;
  label: string;
  icon?: string;
  color?: number | string | null;
  active?: boolean;
}

export interface ThymerFieldConfig {
  id: string;
  label: string;
  type: string;
  icon?: string;
  many?: boolean;
  read_only?: boolean;
  active?: boolean;
  choices?: ThymerChoiceConfig[];
  number_format?: string;
  filter_colguid?: string;
}

export interface ThymerViewConfig {
  id: string;
  label: string;
  type: string;
  icon?: string;
  shown?: boolean;
  field_ids?: string[];
  sort_field_id?: string | null;
  sort_dir?: 'asc' | 'desc';
  group_by_field_id?: string | null;
  query?: string;
  opts?: Record<string, unknown>;
}

/** `_plugin.json` (Thymer's PluginConfiguration) */
export interface ThymerCollectionConfig {
  ver?: number;
  name?: string;
  icon?: string;
  color?: number | null;
  item_name?: string;
  description?: string;
  fields?: ThymerFieldConfig[];
  views?: ThymerViewConfig[];
  sidebar_record_sort_field_id?: string;
  sidebar_record_sort_dir?: 'asc' | 'desc';
  show_sidebar_items?: boolean;
  related_query?: string;
  custom?: Record<string, unknown>;
  managed?: { fields?: boolean; views?: boolean; sidebar?: boolean };
  [key: string]: unknown;
}

export interface ThymerCollection {
  /** folder name, also the collection name in Thymer (sanitised) */
  dir: string;
  /** from the pages' `collection_guid` (empty collections have none) */
  guid?: string;
  config: ThymerCollectionConfig | null;
  code: string;
  css: string;
  journal: boolean;
}

export interface ThymerPage {
  path: string;
  dir: string;
  /** file name without .md */
  base: string;
  guid?: string;
  collectionGuid?: string;
  created?: string;
  modified?: string;
  /** frontmatter in file order, system keys removed */
  front: [string, FrontValue][];
  lines: ThymerLine[];
  journal?: { date: string; userGuid?: string; /** another member's journal: the name from the file */ member?: string };
}

export type ThymerLineType =
  | 'text'
  | 'ulist'
  | 'olist'
  | 'task'
  | 'heading'
  | 'quote'
  | 'hr'
  | 'code'
  | 'container'
  | 'image'
  | 'file'
  | 'transclusion'
  | 'query'
  | 'media'
  | 'linkbtn'
  | 'banner'
  | 'empty';

export interface ThymerLine {
  type: ThymerLineType;
  text: string;
  guid?: string;
  /** task marker, e.g. "[!]" */
  marker?: string;
  /** heading size */
  level?: number;
  /** code language */
  lang?: string;
  /** container style: '' (plain block / column), note, warning, quote, row, col */
  style?: string;
  /** link target for image/file/transclusion/linkbtn lines */
  target?: string;
  attrs: Record<string, string>;
  children: ThymerLine[];
  line: number;
}

export interface ThymerExport {
  /** workspace folder name inside the ZIP */
  workspace: string;
  collections: ThymerCollection[];
  pages: ThymerPage[];
  /** attachments by path relative to the workspace folder, e.g. "files/diagram.png" */
  files: Map<string, Uint8Array>;
  issues: ImportIssue[];
}

// ---------------------------------------------------------------- reading files

/** Read a Thymer export from a ZIP (bytes) or a list of files (e.g. a Markdown Mirror folder). */
export async function readThymerExport(input: Uint8Array | ExportEntry[]): Promise<ThymerExport> {
  return parseThymerExport(await readEntries(input, 'This is not a ZIP file. Choose the ZIP from Thymer’s Settings → Export → Markdown Export.'));
}

/** the code Thymer puts in every new collection (comments and whitespace removed) */
const BOILERPLATE = /^classPluginextends(?:CollectionPlugin|JournalCorePlugin)\{(?:onLoad\(\)\{\})?\}$/;
const JOURNAL_GUID = /^S-([0-9A-Z]+)-([0-9A-Za-z]+)-\d+-(\d{4})(\d{2})(\d{2})$/;
const JOURNAL_FILE = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?$/;

export function parseThymerExport(entries: (ExportEntry | ZipEntry)[]): ThymerExport {
  const issues: ImportIssue[] = [];
  const clean = entries
    .map((e) => ({ path: e.path.replace(/\\/g, '/').replace(/^\.?\//, ''), data: e.data }))
    .filter((e) => !e.path.split('/').some((s) => s.startsWith('.') || s === '__MACOSX' || s === 'trashed'));

  // The workspace folder is the parent of the collection folders: find it from _plugin.json files,
  // or failing that from the shallowest .md files (<root>/<Collection>/<Page>.md).
  const plugins = clean.filter((e) => /(^|\/)_plugin\.json$/.test(e.path));
  const mds = clean.filter((e) => /\.md$/i.test(e.path));
  const depth = (p: string) => p.split('/').length;
  let root = '';
  if (plugins.length) root = parentDir(parentDir(plugins.sort((a, b) => depth(a.path) - depth(b.path))[0].path));
  else if (mds.length) root = parentDir(parentDir(mds.sort((a, b) => depth(a.path) - depth(b.path))[0].path));
  const prefix = root ? root + '/' : '';
  const rel = (p: string) => (p.startsWith(prefix) ? p.slice(prefix.length) : null);

  const collections = new Map<string, ThymerCollection>();
  const coll = (dir: string) => {
    let c = collections.get(dir);
    if (!c) collections.set(dir, (c = { dir, config: null, code: '', css: '', journal: false }));
    return c;
  };
  const files = new Map<string, Uint8Array>();
  const pages: ThymerPage[] = [];

  for (const e of clean) {
    const r = rel(e.path);
    if (r === null) continue;
    const parts = r.split('/');
    if (parts[0] === 'files' && parts.length >= 2) {
      files.set(r, asBytes(e.data));
      continue;
    }
    if (parts.length !== 2) continue; // Thymer ignores Markdown outside collection folders
    const [dir, name] = parts;
    if (name === '_plugin.json') {
      try {
        coll(dir).config = JSON.parse(asText(e.data)) as ThymerCollectionConfig;
      } catch {
        coll(dir);
        issues.push({ level: 'warn', code: 'parse', message: `Could not read the collection settings in ${dir}/_plugin.json`, where: dir });
      }
    } else if (name === '_plugin.js') coll(dir).code = asText(e.data);
    else if (name === '_plugin.css') coll(dir).css = asText(e.data);
    else if (/\.md$/i.test(name) && !name.startsWith('_')) {
      coll(dir);
      pages.push(parsePage(dir, name, asText(e.data), issues));
    }
  }

  for (const c of collections.values()) {
    const ps = pages.filter((p) => p.dir === c.dir);
    c.guid = ps.find((p) => p.collectionGuid)?.collectionGuid;
    c.journal = /\bJournalCorePlugin\b/.test(c.code) || ps.some((p) => p.guid && JOURNAL_GUID.test(p.guid));
  }
  for (const p of pages) {
    const c = collections.get(p.dir)!;
    if (!c.journal) continue;
    const m = JOURNAL_FILE.exec(p.base);
    const g = p.guid ? JOURNAL_GUID.exec(p.guid) : null;
    const date = g ? `${g[3]}-${g[4]}-${g[5]}` : m?.[1];
    if (!date) continue;
    p.journal = { date, userGuid: g?.[2], member: m?.[2] ? m[2].replace(/_/g, ' ') : undefined };
  }
  if (!collections.size) issues.push({ level: 'warn', code: 'parse', message: 'No Thymer collections found. Choose the ZIP from Thymer’s Settings → Export → Markdown Export.' });
  return { workspace: root.split('/').pop() || 'Thymer', collections: [...collections.values()], pages, files, issues };
}

// ---------------------------------------------------------------- one page

function parsePage(dir: string, name: string, src: string, issues: ImportIssue[]): ThymerPage {
  const lines = src.split('\n');
  const { entries, end } = parseFrontmatter(lines);
  const page: ThymerPage = { path: dir + '/' + name, dir, base: name.replace(/\.md$/i, ''), front: [], lines: [] };
  for (const [k, v] of entries) {
    const s = Array.isArray(v) ? v[0] : v;
    if (k === 'guid') page.guid = s;
    else if (k === 'collection_guid') page.collectionGuid = s;
    else if (k === 'created') page.created = s;
    else if (k === 'modified') page.modified = s;
    else page.front.push([k, v]);
  }
  page.lines = parseBody(lines, end, page.path, issues);
  return page;
}

// Line trailers, exactly as Thymer's importer reads them: `{#GUID}`, `{#GUID type=x k=v}`, ` {k=v}`.
const ATTRS = String.raw`(?:\w+(?:="[^"]*"|=[^\s}]*)?)(?:\s+\w+(?:="[^"]*"|=[^\s}]*)?)*`;
const TRAILER_GUID = new RegExp(String.raw`\s?\{#([^\s{}]+)(?:\s+(${ATTRS}))?\}\s*$`);
const TRAILER_ATTRS = new RegExp(String.raw`\s\{(${ATTRS})\}\s*$`);
const TASK = /^(?:[-*]\s+)?(\[[^\]]{1,2}\])(?:\s(.*))?$/su;
const MARKERS: Record<string, TaskStatus> = {
  '[ ]': 'todo',
  '[>]': 'inprogress',
  '[￫]': 'inprogress',
  '[|]': 'waiting',
  '[⧚]': 'waiting',
  '[$]': 'billing',
  '[!]': 'important',
  '[⁉]': 'important',
  '[?]': 'discuss',
  '[^]': 'alert',
  '[#]': 'waiting',
  '[⚠]': 'alert',
  '[*]': 'starred',
  '[★]': 'starred',
  '[x]': 'done',
  '[X]': 'done',
  '[✔]': 'done',
  '[c]': 'canceled',
};

function parseAttrs(s: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!s) return out;
  for (const m of s.matchAll(/(\w+)(?:="([^"]*)"|=([^\s}]*))?/g)) out[m[1]] = m[2] ?? m[3] ?? '';
  return out;
}

function parseBody(lines: string[], start: number, where: string, issues: ImportIssue[]): ThymerLine[] {
  // Markdown Export ("clean") indents with 4 spaces; Markdown Mirror's annotated files use 2 and put
  // a {#guid} trailer on every line.
  let trailers = 0;
  let nonBlank = 0;
  for (let i = start; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    nonBlank++;
    if (/\{#[^\s{}]+[^{}]*\}\s*$/.test(lines[i])) trailers++;
  }
  const unit = nonBlank && trailers / nonBlank > 0.5 ? 2 : 4;
  const measure = (ws: string) => {
    let cols = 0;
    for (const ch of ws) cols += ch === '\t' ? unit : 1;
    return cols;
  };

  const roots: ThymerLine[] = [];
  type Frame = { depth: number; node: ThymerLine; heading?: number };
  const stack: Frame[] = [];
  const place = (node: ThymerLine, depth: number) => {
    const heading = node.type === 'heading' ? (node.level ?? 1) : undefined;
    // A frame owns a new line when it is shallower, or when it is a heading at the same depth and
    // the line is not a heading of the same or a higher level (Thymer: headings own their section).
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.depth < depth) break;
      if (top.depth === depth && top.heading !== undefined && (heading === undefined || heading > top.heading)) break;
      stack.pop();
    }
    (stack.length ? stack[stack.length - 1].node.children : roots).push(node);
    stack.push({ depth, node, heading });
  };

  // Blank lines (Thymer's empty lines) are kept only when lines hang under them, so they never
  // close a block or a heading section by accident.
  let blank: { depth: number; line: number } | null = null;
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i];
    const indentStr = /^[ \t]*/.exec(raw)![0];
    const depth = Math.floor(measure(indentStr) / unit);
    let body = raw.slice(indentStr.length);
    const lineNo = i + 1;

    if (!body.trim()) {
      blank = { depth, line: lineNo };
      continue;
    }
    if (blank && depth > blank.depth) place({ type: 'empty', text: '', attrs: {}, children: [], line: blank.line }, blank.depth);
    blank = null;

    // fenced code: the content lines are the code block's (Thymer: child) lines, indented like the fence
    const fence = /^(`{3,}|~{3,})([^`\s{]*)\s*$/.exec(body);
    if (fence) {
      const code: string[] = [];
      let guid: string | undefined;
      let attrs: Record<string, string> = {};
      let j = i + 1;
      for (; j < lines.length; j++) {
        const l = lines[j];
        const stripped = l.slice(Math.min(indentStr.length, /^[ \t]*/.exec(l)![0].length));
        const close = stripped.replace(TRAILER_GUID, (_m, g: string, a?: string) => ((guid = g), (attrs = parseAttrs(a)), '')).replace(TRAILER_ATTRS, (_m, a: string) => ((attrs = parseAttrs(a)), ''));
        if (close.trimEnd() === fence[1]) break;
        guid = undefined;
        attrs = {};
        code.push(stripped);
      }
      if (j >= lines.length) issues.push({ level: 'warn', code: 'parse', message: 'A code block was not closed; it runs to the end of the page', where: `${where}:${lineNo}` });
      place({ type: 'code', text: code.join('\n'), lang: fence[2] || undefined, guid, attrs, children: [], line: lineNo }, depth);
      i = j;
      continue;
    }

    let guid: string | undefined;
    let attrs: Record<string, string> = {};
    const tg = TRAILER_GUID.exec(body);
    if (tg) {
      guid = tg[1] === 'new' ? undefined : tg[1];
      attrs = parseAttrs(tg[2]);
      body = body.slice(0, tg.index);
    } else {
      const ta = TRAILER_ATTRS.exec(body);
      if (ta) {
        attrs = parseAttrs(ta[1]);
        body = body.slice(0, ta.index);
      }
    }

    // ::: blocks. "::: style" opens (style may be empty: a plain block or a column), ":::" closes the
    // open block at this depth. Editors that strip the trailing space of "::: " still work: a bare
    // ":::" with no block open at its depth opens one.
    const cont = /^:::(?:\s+(\S*))?\s*$/.exec(body);
    if (cont) {
      const isBareClose = body.trimEnd() === ':::' && !/^:::\s/.test(body);
      const openAt = stack.findLastIndex((f) => f.node.type === 'container' && f.depth === depth);
      if (isBareClose && openAt >= 0) {
        stack.length = openAt;
        continue;
      }
      place({ type: 'container', text: '', style: attrs.style ?? cont[1] ?? '', guid, attrs, children: [], line: lineNo }, depth);
      continue;
    }

    place(classify(body, guid, attrs, lineNo), depth);
  }
  return roots;
}

function classify(body: string, guid: string | undefined, attrs: Record<string, string>, line: number): ThymerLine {
  const node = (type: ThymerLineType, text: string, extra: Partial<ThymerLine> = {}): ThymerLine => ({ type, text: text.trimEnd(), guid, attrs, children: [], line, ...extra });
  const forced = attrs.type;
  if (forced === 'text') return node('text', body);
  if (forced === 'heading') return node('heading', body.replace(/^#{1,6}\s+/, ''), { level: clampLevel(attrs.hsize) });
  if (forced === 'ulist' || forced === 'olist') return node(forced, body.replace(/^(?:[-+*]|\d+[.)])\s*/, ''));
  if (/^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/.test(body)) return node('hr', '');
  let m: RegExpExecArray | null;
  if ((m = /^(#{1,6})\s+(.+)$/s.exec(body))) return node('heading', m[2], { level: m[1].length });
  if ((m = /^>\s?(.*)$/s.exec(body))) return node('quote', m[1]);
  if ((m = TASK.exec(body)) && MARKERS[m[1]]) return node('task', m[2] ?? '', { marker: m[1] });
  if ((m = /^[-+*](?:\s+(.*))?$/s.exec(body))) return node('ulist', m[1] ?? '');
  if ((m = /^(\d+)[.)]\s+(.+)$/s.exec(body))) return node('olist', m[2]);
  if ((m = /^\{\{query:(.*)\}\}\s*$/.exec(body))) return node('query', m[1]);
  if ((m = /^\{\{media:(.*)\}\}\s*$/.exec(body))) return node('media', '', { target: m[1] });
  if ((m = /^\[([^\]]*)\]\((?:buttonref:|ref:)([^)]*)\)\s*$/.exec(body))) return node('linkbtn', m[1], { target: m[2] });
  if ((m = /^(?:====|===>|===\+) (.*) (?:====|<===|\+===)$/.exec(body))) return node('banner', m[1]);
  if ((m = /^!\[([^\]]*)\]\(((?:[^()]|\([^()]*\))*)\)\s*$/.exec(body))) {
    const target = m[2].trim();
    if (target.startsWith('^') || /\.md(?:[#?].*)?$/i.test(target)) return node('transclusion', m[1], { target });
    return node('image', m[1], { target });
  }
  if ((m = /^\[([^\]]*)\]\(((?:file:|(?:\.\.\/)?files\/)(?:[^()]|\([^()]*\))*)\)\s*$/.exec(body))) return node('file', m[1], { target: m[2].trim() });
  return node('text', body);
}

const clampLevel = (s: string | number | undefined) => Math.max(1, Math.min(6, Number.parseInt(String(s ?? '1'), 10) || 1));

// ---------------------------------------------------------------- planning (resolve into Sage's model)

const PAGE = 'tmrp_';
const BLOCK = 'tmrb_';
const COLL = 'tmrc_';
/** Thymer's built-in fields, which map onto page attributes rather than properties */
const BUILTIN = new Set(['title', 'updated_at', 'created_at', 'banner', 'icon', 'parent_page', 'collection']);

const FIELD_TYPES: Record<string, FieldType> = {
  text: 'text',
  number: 'number',
  choice: 'choice',
  datetime: 'datetime',
  user: 'user',
  record: 'record',
  hashtag: 'tag',
  url: 'url',
  file: 'file',
  image: 'image',
  banner: 'image',
};

/** Resolve an export into Sage's model without writing anything. */
export function planThymerImport(ws: Workspace, exp: ThymerExport): ImportPlan {
  const issues: ImportIssue[] = [...exp.issues];
  const warn = (code: string, message: string, where?: string) => issues.push({ level: 'warn', code, message, where });
  const info = (code: string, message: string, where?: string) => issues.push({ level: 'info', code, message, where });
  const store = ws.store;
  const members = ws.members;
  const principal = ws.principal;

  // ---- collections
  const journalTarget = store.journalCollection() ?? store.collections.get('journal');
  const collByDir = new Map<string, PlanCollection>();
  const collById = new Map<string, PlanCollection>();
  const collByGuid = new Map<string, PlanCollection>();
  const fieldMaps = new Map<string, Map<string, Field>>(); // dir -> thymer field id -> Sage field
  for (const c of exp.collections) {
    const cfg = c.config ?? {};
    const name = cfg.name || c.dir;
    const id = c.journal ? (journalTarget?.id ?? 'journal') : COLL + (c.guid ?? 'h' + hash('dir:' + c.dir));
    const existing = store.collections.get(id);
    const fields: Field[] = [];
    const fmap = new Map<string, Field>();
    for (const f of cfg.fields ?? []) {
      if (BUILTIN.has(f.id)) continue;
      if (f.active === false) {
        info('field-archived', `Archived property “${f.label}” was skipped`, name);
        continue;
      }
      const type = FIELD_TYPES[f.type];
      if (!type) {
        if (f.type === 'dynamic') warn('field-computed', `Computed property “${f.label}” comes from plugin code; its values are not in the export`, name);
        else warn('field-type', `Property “${f.label}” has a type Sage doesn’t have (${f.type}); its values are kept on the pages as carried-over properties`, name);
        continue;
      }
      const field: Field = { id: f.id, label: f.label, type };
      if (f.icon && /^ti-/.test(f.icon)) field.icon = f.icon;
      if (f.many || type === 'tag') field.many = true;
      if (f.read_only) field.readOnly = true;
      if (type === 'choice') field.choices = (f.choices ?? []).map((ch, i) => ({ id: ch.id, label: ch.label, color: choiceColor(ch.color, i) }));
      if (type === 'number' && f.number_format && !['plain', 'formatted'].includes(f.number_format)) {
        field.numberFormat = 'currency';
        info('number-format', `“${f.label}” is a ${f.number_format} amount; Sage shows it as currency without the code`, name);
      }
      if (type === 'record' && f.filter_colguid) field.filterCollection = f.filter_colguid; // a Thymer guid until resolved below
      if (f.type === 'banner') info('field-banner', `Banner property “${f.label}” became an image property`, name);
      fields.push(field);
      fmap.set(f.id, field);
    }
    const views: View[] = [];
    for (const v of cfg.views ?? []) {
      if (v.shown === false) {
        info('view-hidden', `Hidden view “${v.label}” was skipped`, name);
        continue;
      }
      const mapped = mapView(v, fmap, fields);
      if (mapped) views.push(mapped);
      else warn('view-type', `View “${v.label}” is a ${v.type === 'record' ? 'single-page' : v.type} view, which Sage doesn’t have`, name);
    }
    const sortKey = mapSortField(cfg.sidebar_record_sort_field_id, fmap);
    const plan: PlanCollection = {
      id,
      journal: c.journal,
      name: c.journal ? (existing?.name ?? 'Journal') : name,
      icon: cfg.icon && /^ti-/.test(cfg.icon) ? cfg.icon : c.journal ? 'ti-calendar-event' : 'ti-folder',
      description: cfg.description || null,
      itemName: cfg.item_name || null,
      fields,
      views,
      related: cfg.related_query || null,
      sidebar: c.journal ? null : { display: 'list', sortFieldId: sortKey ?? 'modified', sortDir: cfg.sidebar_record_sort_dir ?? 'desc' },
      source: c.dir,
    };
    collByDir.set(c.dir, plan);
    collById.set(id, plan);
    if (c.guid) collByGuid.set(c.guid, plan);
    fieldMaps.set(c.dir, fmap);

    if (!existing && !c.journal) {
      const same = store.liveCollections().find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (same) info('collection-name', `A collection called “${name}” already exists; the Thymer one is imported next to it`, name);
    }
    const code = c.code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '').replace(/^export/, '');
    if (code && !BOILERPLATE.test(code)) warn('plugin-code', `Collection plugin code was not installed (${c.code.split('\n').length} lines in ${c.dir}/_plugin.js)`, name);
    if (c.css.trim()) warn('plugin-css', `Collection CSS was not applied (${c.dir}/_plugin.css)`, name);
    if (cfg.custom && Object.keys(cfg.custom).length) warn('plugin-config', `Plugin settings (“custom”: ${Object.keys(cfg.custom).join(', ')}) were not imported`, name);
  }
  // record fields restricted to a collection: point them at the Sage id of that collection
  for (const pc of collById.values())
    for (const f of pc.fields)
      if (f.filterCollection) {
        const target = collByGuid.get(f.filterCollection)?.id;
        if (target) f.filterCollection = target;
        else delete f.filterCollection;
      }

  // ---- people: the exporting user is the one whose journals have no name suffix
  const userNames = new Map<string, string>(); // thymer user guid -> display name (from mentions)
  let meGuid: string | undefined;
  for (const p of exp.pages) if (p.journal && !p.journal.member && p.journal.userGuid) meGuid ??= p.journal.userGuid;
  const scanUsers = (s: string) => {
    for (const m of s.matchAll(/@\[([^\]]*)\]\{user=([^\s}]+)\}/g)) userNames.set(m[2], m[1]);
  };
  for (const p of exp.pages) walkLines(p.lines, (l) => scanUsers(l.text));
  const memberByName = (name: string): Member | undefined => {
    const n = name.trim().replace(/^@/, '').toLowerCase();
    if (!n) return undefined;
    return members.find((m) => m.name.toLowerCase() === n || m.handle.toLowerCase() === n || m.email?.toLowerCase() === n);
  };
  const meName = () => (meGuid ? userNames.get(meGuid) : undefined);
  const userFor = (guid: string | undefined, name: string): Member | undefined => {
    if (guid && guid === meGuid) return members.find((m) => m.id === principal) ?? { id: principal, name: ws.actor.name, handle: principal, role: 'member' };
    if (!guid && meName() && name.toLowerCase() === meName()!.toLowerCase()) return userFor(meGuid, name);
    return memberByName(name);
  };

  // ---- pages: ids, true titles, parents
  const byPath = new Map<string, ThymerPage>();
  const byGuid = new Map<string, ThymerPage>();
  for (const p of exp.pages) {
    byPath.set(p.path.toLowerCase(), p);
    if (p.guid) byGuid.set(p.guid, p);
  }
  // Titles come from file names, which Thymer sanitises ("Q3: plans" → "Q3 plans.md") and
  // de-duplicates ("Notes-2.md"). Links carry the real title as their label, so use it when it
  // sanitises back to the file name.
  const labels = new Map<ThymerPage, string>();
  const linkRe = /\[([^\]]+)\]\(((?:[^()]|\([^()]*\))*?\.md)\)/g;
  const scanLabels = (text: string, fromDir: string) => {
    for (const m of text.matchAll(linkRe)) {
      const target = resolvePath(byPath, fromDir, m[2]);
      if (target && !labels.has(target) && sanitizeTitle(m[1]) === target.base) labels.set(target, m[1]);
    }
  };
  for (const p of exp.pages) {
    walkLines(p.lines, (l) => scanLabels(l.text + ' ' + (l.target ?? ''), p.dir));
    for (const [, v] of p.front) for (const s of Array.isArray(v) ? v : [v]) scanLabels(s, p.dir);
  }

  const journalPageId = (date: string, user: string) => 'j' + date.replace(/-/g, '') + '_' + user.replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const otherJournals = new Map<string, number>();
  interface Meta {
    page: ThymerPage;
    id: ID;
    key: string;
    title: string;
    coll: PlanCollection;
    journalDate: string | null;
    journalUser: string | null;
  }
  const metas = new Map<ThymerPage, Meta>();
  for (const p of exp.pages) {
    const coll = collByDir.get(p.dir)!;
    const key = p.guid ?? 'h' + hash('path:' + p.path);
    let title = labels.get(p) ?? p.base;
    if (!labels.has(p)) {
      const dup = /^(.*)-(\d+)$/.exec(p.base);
      if (dup && byPath.has((p.dir + '/' + dup[1] + '.md').toLowerCase())) title = dup[1];
    }
    let journalDate: string | null = null;
    let journalUser: string | null = null;
    let id = PAGE + key;
    let collection = coll;
    if (p.journal) {
      const who = p.journal.member ? memberByName(p.journal.member) : userFor(p.journal.userGuid ?? meGuid, '');
      const user = p.journal.member ? who?.id : principal;
      if (user) {
        journalDate = p.journal.date;
        journalUser = user;
        id = journalPageId(journalDate, journalUser);
        title = journalDate;
      } else {
        // another member's journal, and nobody by that name here: keep it as a page of its own
        otherJournals.set(p.journal.member!, (otherJournals.get(p.journal.member!) ?? 0) + 1);
        title = `${p.journal.date} (${p.journal.member})`;
        collection = otherJournalCollection();
      }
    }
    metas.set(p, { page: p, id, key, title, coll: collection, journalDate, journalUser });
  }
  function otherJournalCollection(): PlanCollection {
    const id = COLL + 'journals_others';
    let c = collById.get(id);
    if (!c) {
      c = { id, journal: false, name: 'Journals (other members)', icon: 'ti-notebook', description: 'Journal days of Thymer members who aren’t in this workspace', itemName: 'Day', fields: [], views: [], related: null, sidebar: { display: 'list', sortFieldId: 'title', sortDir: 'desc' }, source: '' };
      collById.set(id, c);
    }
    return c;
  }
  for (const [name, n] of otherJournals) warn('journal-other', `${n} journal day${n === 1 ? '' : 's'} of “${name}”, who isn’t a member here, became pages in “Journals (other members)”`, name);

  // Sage links pages by title, so give every imported page a title no other page has: that way a
  // [[link]] always reaches the page the Thymer link pointed at.
  const ordered = [...metas.values()].filter((m) => !m.journalDate).sort((a, b) => (a.page.created ?? '').localeCompare(b.page.created ?? '') || a.page.path.localeCompare(b.page.path));
  const claims = ordered.map((m) => ({ title: m.title, collectionName: m.coll.name, where: m.page.path }));
  claimTitles(ws, claims, new Set([...metas.values()].map((m) => m.id)), info);
  ordered.forEach((m, i) => (m.title = claims[i].title));

  // line identities from {#GUID} trailers
  const lineIds = new Map<string, ID>();
  for (const p of exp.pages) walkLines(p.lines, (l) => l.guid && lineIds.set(l.guid, BLOCK + l.guid));

  // ---- text conversion
  const stats = { lines: 0, tasks: 0, links: 0 };
  const usedFiles = new Map<string, Uint8Array>();
  const fileUrl = (target: string, where: string): string | null => {
    const path = target.replace(/^\.\.\//, '').split(/[?#]/)[0];
    const decoded = safeDecode(path);
    const data = exp.files.get(path) ?? exp.files.get(decoded);
    if (!data) {
      warn('file-missing', `Attachment ${decoded} is not in the export`, where);
      return null;
    }
    usedFiles.set(exp.files.has(path) ? path : decoded, data);
    return FILE_URL + (exp.files.has(path) ? path : decoded);
  };
  const pageLink = (target: ThymerPage, label: string) => {
    const t = metas.get(target)!.title;
    stats.links++;
    return label && label !== t && label !== target.base ? `[[${t}|${label}]]` : `[[${t}]]`;
  };
  /** `^GUID`, `ref:GUID`, `buttonref:GUID#view=V` → Sage text */
  const guidRef = (raw: string, label: string, where: string): string => {
    const [guid, frag] = raw.replace(/^(?:\^|ref:|buttonref:)/, '').split('#');
    const p = byGuid.get(guid);
    if (p) return pageLink(p, label === guid ? '' : label);
    const b = lineIds.get(guid);
    if (b) {
      stats.links++;
      return `((${b}))`;
    }
    const c = collByGuid.get(guid);
    if (c) {
      if (frag) info('view-link', `A link to a view of “${c.name}” now names the collection`, where);
      return label && label !== guid ? label : c.name;
    }
    warn('ref-missing', 'A reference points to a line or page that isn’t in the export (Thymer only writes line ids for lines referenced on the same page)', where);
    return label && label !== guid ? label : '(reference not in export)';
  };

  const convert = (src: string, page: ThymerPage, where: string): string => {
    let out = '';
    // code spans are verbatim; everything else is converted
    const parts = src.split(/(`[^`\n]*`)/);
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        out += parts[i];
        continue;
      }
      out += convertPlain(parts[i], page, where);
    }
    return out;
  };
  const INLINE = /@\[([^\]]*)\]\{user=([^\s}]+)\}|@\[([^\]]*)\]\{date=([^}]+)\}|(!?)\[((?:[^\]\\]|\\.)*)\]\(((?:[^()]|\([^()]*\))*)\)|<icon:([^>]+)>|<datetime:([^>]*)>|__([^_\n]+)__/g;
  const convertPlain = (src: string, page: ThymerPage, where: string): string => {
    let out = '';
    let last = 0;
    for (const m of src.matchAll(INLINE)) {
      let gap = src.slice(last, m.index);
      // a chip written right after the previous one or a word ("…](^id)for today") needs a space in plain text
      if (last > 0 && /^[\p{L}\p{N}]/u.test(gap) && /[)}]$/.test(src.slice(0, last))) gap = ' ' + gap;
      out += escapePlain(gap, out);
      last = m.index! + m[0].length;
      // Sage reads @dates and @mentions only after a space or bracket
      const sep = out && !/[\s([{"'>]$/.test(out) ? ' ' : '';
      if (m[2] !== undefined) {
        const u = userFor(m[2], m[1]);
        if (u) out += sep + '@' + u.handle;
        else {
          warn('mention-unmatched', `@${m[1]} isn’t a member here; the mention is kept as text`, where);
          out += '\\@' + m[1];
        }
      } else if (m[4] !== undefined) {
        const d = dateText(m[4], m[3], where);
        out += d.startsWith('@') ? sep + d : d;
      }
      else if (m[7] !== undefined) out += linkText(m[5] === '!', m[6], m[7].trim(), page, where);
      else if (m[8] !== undefined) {
        info('icon-inline', 'Inline icons were left out', where);
        // "the <icon:x> icon" → "the icon", not "the  icon"
        if (/\s$/.test(out) && /^\s/.test(src.slice(last))) out = out.replace(/\s+$/, '');
      }
      else if (m[9] !== undefined) out += m[9];
      else if (m[10] !== undefined) {
        info('underline', 'Underlined text became plain text (Sage has no underline)', where);
        out += m[10];
      }
    }
    let tail = src.slice(last);
    if (last > 0 && /^[\p{L}\p{N}]/u.test(tail) && /[)}]$/.test(src.slice(0, last))) tail = ' ' + tail;
    return out + escapePlain(tail, out);
  };
  const dateText = (value: string, label: string, where: string): string => {
    const [a, b] = value.split('..');
    const one = (s: string) => {
      const m = /^(\d{4}-\d{2}-\d{2})?(?:T(\d{2}:\d{2})(?::\d{2})?)?(?:@.*)?$/.exec(s.trim());
      if (!m || !m[1]) return null;
      return '@' + m[1] + (m[2] ? 'T' + m[2] : '');
    };
    const sa = one(a);
    if (!sa) return label;
    if (b === undefined) return sa;
    const sb = one(b);
    info('date-range', 'Date ranges became two dates (start – end)', where);
    return sb ? `${sa} – ${sb}` : sa;
  };
  const linkText = (image: boolean, label: string, target: string, page: ThymerPage, where: string): string => {
    if (/^(?:\^|ref:|buttonref:)/.test(target)) {
      const t = guidRef(target, label, where);
      return image && (t.startsWith('[[') || t.startsWith('((')) ? `{{embed ${t}}}` : t;
    }
    if (/^file:/.test(target)) {
      warn('file-missing', `Attachment “${label || 'file'}” was not in the export`, where);
      return label;
    }
    if (/^(?:\.\.\/)?files\//.test(target)) {
      const u = fileUrl(target, where);
      return u ? `[${label || target.split('/').pop()}](${u})` : label;
    }
    if (/\.md(?:[#?].*)?$/i.test(target) && !/^[a-z][\w+.-]*:/i.test(target)) {
      const p = resolvePath(byPath, page.dir, target);
      if (p) return image ? `{{embed ${pageLink(p, '')}}}` : pageLink(p, label);
      warn('link-missing', `A link to “${label || target}” points to a page that isn’t in the export`, where);
      return label ? `[[${label}]]` : target;
    }
    return `${image ? '!' : ''}[${label}](${target})`;
  };

  // ---- lines → blocks
  const used = new Set<string>(); // line guids already given to a block (ids must be unique workspace-wide)
  const convertLines = (page: ThymerPage, meta: Meta): PlanBlock[] => {
    let seq = 0;
    const idFor = (l: ThymerLine) => {
      seq++;
      if (l.guid && !used.has(l.guid)) {
        used.add(l.guid);
        return BLOCK + l.guid;
      }
      return BLOCK + 'h' + hash(meta.key + '|' + seq);
    };
    const where = (l: ThymerLine) => `${page.path}:${l.line}`;
    const many = (ls: ThymerLine[]): PlanBlock[] => ls.flatMap(one);
    const one = (l: ThymerLine): PlanBlock[] => {
      const w = where(l);
      const mk = (type: BlockType, text: string, extra: Partial<PlanBlock> = {}): PlanBlock[] => {
        const b: PlanBlock = { id: idFor(l), type, text, children: [], ...extra };
        stats.lines++;
        if (type === 'task') stats.tasks++;
        b.children = many(l.children);
        return [b];
      };
      switch (l.type) {
        case 'empty':
          // spacing lines are dropped unless something hangs under them
          return l.children.length ? mk('text', '') : [];
        case 'text':
        case 'ulist':
          return mk('text', convert(l.text, page, w));
        case 'olist':
          return mk('numbered', convert(l.text, page, w));
        case 'task':
          return mk('task', convert(l.text, page, w), { status: MARKERS[l.marker!] ?? 'todo' });
        case 'heading':
          return mk('heading', convert(l.text, page, w), { level: l.level ?? 1 });
        case 'quote':
          return mk('quote', convert(l.text, page, w));
        case 'hr':
          return mk('divider', '');
        case 'banner':
          info('banner', 'ASCII-art banners became headings', w);
          return mk('heading', convert(l.text, page, w), { level: 1 });
        case 'code':
          return mk('code', l.text.replace(/@\[([^\]]*)\]\{user=[^}]*\}/g, '@$1').replace(/@\[([^\]]*)\]\{date=[^}]*\}/g, '$1'), { lang: l.lang ?? null });
        case 'query':
          return mk('text', `{{query ${l.text.trim()}}}`);
        case 'media': {
          const url = l.target ?? '';
          if (/youtu\.?be/.test(url)) return mk('text', `{{youtube ${url}}}`);
          info('media', 'Embedded media other than YouTube became links', w);
          return mk('text', url);
        }
        case 'linkbtn':
          return mk('text', guidRef(l.target ?? '', l.text, w));
        case 'transclusion': {
          const t = l.target ?? '';
          if (t.startsWith('^')) return mk('text', `{{embed ${guidRef(t, '', w)}}}`);
          const p = resolvePath(byPath, page.dir, t);
          if (p) return mk('text', `{{embed ${pageLink(p, '')}}}`);
          warn('link-missing', `A transclusion points to “${l.text || t}”, which isn’t in the export`, w);
          return mk('text', l.text);
        }
        case 'image': {
          const t = l.target ?? '';
          if (/^https?:|^data:/.test(t)) return mk('image', l.text, { url: t });
          const u = /^file:/.test(t) ? (warn('file-missing', `Image “${l.text}” was not in the export`, w), null) : fileUrl(t, w);
          return u ? mk('image', l.text, { url: u }) : mk('text', l.text ? `(missing image: ${l.text})` : '(missing image)');
        }
        case 'file': {
          const t = l.target ?? '';
          if (t === 'file:' || t === 'file') {
            warn('file-missing', 'An attachment line without a file was skipped', w);
            return l.children.length ? mk('text', '') : [];
          }
          const u = /^file:/.test(t) ? (warn('file-missing', `Attachment “${l.text}” was not in the export`, w), null) : fileUrl(t, w);
          return u ? mk('file', l.text, { url: u }) : mk('text', l.text ? `(missing file: ${l.text})` : '(missing file)');
        }
        case 'container': {
          const style = l.style ?? '';
          if (style === 'note' || style === 'warning' || style === 'quote') {
            // like Sage's own Markdown: a leading plain line is the block's text
            const kids = l.children.filter((c) => c.type !== 'empty' || c.children.length);
            const first = kids[0];
            const lead = first && (first.type === 'text' || first.type === 'ulist') && !first.children.length ? first : null;
            const b: PlanBlock = {
              id: idFor(l),
              type: style === 'quote' ? 'quote' : 'callout',
              text: lead ? convert(lead.text, page, where(lead)) : '',
              lang: style === 'quote' ? null : style,
              children: [],
            };
            stats.lines++;
            b.children = many(lead ? kids.slice(1) : kids);
            return [b];
          }
          // plain blocks, rows of columns and columns: Sage has no frames, so their lines move up a level
          info('columns', 'Columns and plain blocks were flattened into the outline', w);
          return many(l.children);
        }
      }
    };
    return many(page.lines);
  };

  // ---- properties
  const propsFor = (page: ThymerPage) => {
    const cfg = exp.collections.find((c) => c.dir === page.dir)?.config;
    const fmap = fieldMaps.get(page.dir)!;
    const cfgFields = cfg?.fields ?? [];
    const props: Record<string, unknown> = {};
    let icon: string | null = null;
    let banner: string | null = null;
    let parentId: ID | null = null;
    const w = page.path;
    for (const [key, value] of page.front) {
      const norm = normLabel(key);
      const def = cfgFields.find((f) => f.label === key) ?? cfgFields.find((f) => normLabel(f.label) === norm);
      const builtin = def ? (BUILTIN.has(def.id) ? def.id : null) : ({ banner: 'banner', icon: 'icon', 'sub page of': 'parent_page', collection: 'collection', title: 'title' } as Record<string, string>)[norm] ?? null;
      const values = (Array.isArray(value) ? value : [value]).filter((v) => v !== '');
      if (builtin === 'collection' || builtin === 'title' || builtin === 'created_at' || builtin === 'updated_at') continue;
      if (builtin === 'icon') {
        icon = values[0] && /^ti-[a-z0-9-]+$/.test(values[0]) ? values[0] : null;
        continue;
      }
      if (builtin === 'banner') {
        const v = values[0];
        if (!v) continue;
        if (/^(?:\.\.\/)?files\//.test(v)) banner = fileUrl(v.replace(/\s*\(blob:[^)]*\)$/, ''), w);
        else if (/^https?:/.test(v)) banner = v;
        else info('builtin-image', `Thymer’s built-in banner images (${v}) aren’t available in Sage`, w);
        continue;
      }
      if (builtin === 'parent_page') {
        const m = /^\[[^\]]*\]\(((?:[^()]|\([^()]*\))*)\)$/.exec(values[0] ?? '');
        const target = m ? resolvePath(byPath, page.dir, m[1]) : undefined;
        if (target) parentId = metas.get(target)!.id;
        else if (values[0]) warn('link-missing', `The parent page “${values[0]}” isn’t in the export`, w);
        continue;
      }
      const field = def ? fmap.get(def.id) : undefined;
      if (!field) {
        if (!values.length) continue;
        // not a property of the collection: keep it on the page, like Thymer's carried-over properties
        props[key] = values.length === 1 ? values[0] : values;
        if (!def) info('carried-over', `“${key}” isn’t a property of the collection; kept on the page as a carried-over property`, w);
        continue;
      }
      const out: unknown[] = [];
      for (const v of values) {
        const x = propValue(field, v, page, w);
        if (x !== null && x !== undefined && x !== '') out.push(x);
      }
      if (!out.length) continue;
      props[field.id] = field.many ? out : out[0];
      if (!field.many && out.length > 1) info('multi-value', `“${field.label}” had several values; Sage kept the first`, w);
    }
    return { props, icon, banner, parentId };
  };
  const propValue = (f: Field, v: string, page: ThymerPage, w: string): unknown => {
    switch (f.type) {
      case 'number': {
        const n = Number(v.replace(/[^0-9.eE+-]/g, ''));
        if (Number.isFinite(n) && /\d/.test(v)) return n;
        warn('value', `“${v}” isn’t a number (${f.label})`, w);
        return null;
      }
      case 'choice': {
        let ch = f.choices?.find((c) => c.label === v) ?? f.choices?.find((c) => c.label.toLowerCase() === v.toLowerCase());
        if (!ch) {
          ch = { id: 'tmr_' + hash(v), label: v, color: COLORS[(f.choices?.length ?? 0) % COLORS.length] };
          f.choices = [...(f.choices ?? []), ch];
          info('choice-added', `Option “${v}” was added to “${f.label}”`, w);
        }
        return ch.id;
      }
      case 'datetime': {
        const [a, b] = v.split('..');
        const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(a.trim());
        if (!m) {
          warn('value', `“${v}” isn’t a date (${f.label})`, w);
          return null;
        }
        if (b) info('date-range', `“${f.label}” held a date range; Sage kept the start`, w);
        return m[1] + (m[2] ? 'T' + m[2] : '');
      }
      case 'user': {
        const u = userFor(undefined, v);
        if (u) return u.id;
        warn('user-unmatched', `“${v}” (${f.label}) isn’t a member here; kept as text`, w);
        return v;
      }
      case 'record': {
        const m = /^\[([^\]]*)\]\(((?:[^()]|\([^()]*\))*)\)$/.exec(v);
        const target = m ? resolvePath(byPath, page.dir, m[2]) : undefined;
        if (target) return metas.get(target)!.id;
        warn('link-missing', `“${m ? m[1] : v}” (${f.label}) points to a page that isn’t in the export`, w);
        return null;
      }
      case 'tag':
        return v.replace(/^#/, '');
      case 'file':
      case 'image': {
        const path = v.replace(/\s*\(blob:[^)]*\)$/, '');
        if (/^https?:/.test(path)) return path;
        if (/^(?:\.\.\/)?files\//.test(path)) return fileUrl(path, w);
        info('builtin-image', `Thymer’s built-in images (${v}) aren’t available in Sage`, w);
        return null;
      }
      default:
        return v;
    }
  };

  // ---- assemble
  const pages: PlanPage[] = [];
  for (const meta of metas.values()) {
    const p = meta.page;
    const { props, icon, banner, parentId } = propsFor(p);
    const blocks = convertLines(p, meta);
    pages.push({
      id: meta.id,
      key: meta.key,
      path: p.path,
      collectionId: meta.coll.id,
      title: meta.title,
      icon,
      banner,
      parentId,
      props,
      journalDate: meta.journalDate,
      journalUser: meta.journalUser,
      createdAt: time(p.created),
      updatedAt: time(p.modified),
      blocks,
    });
  }
  const collections = [...collById.values()];
  return {
    source: 'thymer',
    blockPrefix: BLOCK,
    workspace: exp.workspace,
    collections,
    pages,
    files: usedFiles,
    issues,
    summary: {
      collections: collections.length,
      pages: pages.filter((p) => !p.journalDate).length,
      journalPages: pages.filter((p) => p.journalDate).length,
      lines: stats.lines,
      tasks: stats.tasks,
      links: stats.links,
      files: usedFiles.size,
    },
  };
}

function mapView(v: ThymerViewConfig, fmap: Map<string, Field>, fields: Field[]): View | null {
  if (!['table', 'board', 'gallery', 'calendar'].includes(v.type)) return null;
  const view: View = { id: 'tmr_' + v.id, label: v.label || v.type, type: v.type as View['type'] };
  if (v.icon && /^ti-/.test(v.icon)) view.icon = v.icon;
  const ids = (v.field_ids ?? []).filter((id) => fmap.has(id));
  if (v.type !== 'calendar') view.fieldIds = ids;
  const sort = mapSortField(v.sort_field_id ?? undefined, fmap);
  if (sort) view.sortFieldId = sort;
  if (v.sort_dir) view.sortDir = v.sort_dir;
  if (v.type === 'board') view.groupFieldId = v.group_by_field_id && fmap.has(v.group_by_field_id) ? v.group_by_field_id : fields.find((f) => f.type === 'choice')?.id;
  if (v.type === 'calendar') view.dateFieldId = fields.find((f) => f.type === 'datetime')?.id;
  if (v.type === 'gallery') view.showPreviews = !String(v.opts?.gallery_style ?? 'preview').startsWith('cover');
  if (v.query) view.query = v.query;
  return view;
}

function mapSortField(id: string | undefined, fmap: Map<string, Field>): string | undefined {
  if (!id) return undefined;
  if (id === 'title') return 'title';
  if (id === 'updated_at') return 'modified';
  if (id === 'created_at') return 'created';
  return fmap.has(id) ? id : undefined;
}

function choiceColor(c: number | string | null | undefined, i: number): string {
  const n = Number(c);
  if (c !== null && c !== undefined && c !== '' && Number.isInteger(n) && n >= 0 && n < COLORS.length) return COLORS[n];
  return COLORS[(i * 4) % COLORS.length];
}

function walkLines(ls: ThymerLine[], fn: (l: ThymerLine) => void) {
  for (const l of ls) {
    fn(l);
    walkLines(l.children, fn);
  }
}

/** resolve a relative .md link (as written in a page in `fromDir`) to a page */
function resolvePath(byPath: Map<string, ThymerPage>, fromDir: string, target: string): ThymerPage | undefined {
  const t = target.split(/[?#]/)[0];
  for (const cand of [t, safeDecode(t)]) {
    const parts = (cand.startsWith('/') ? cand.slice(1) : fromDir + '/' + cand).split('/');
    const out: string[] = [];
    for (const s of parts) {
      if (s === '..') out.pop();
      else if (s && s !== '.') out.push(s);
    }
    // links from VFS paths look like /thymer/<Collection>/<Page>.md
    const key = out.join('/').toLowerCase();
    const hit = byPath.get(key) ?? byPath.get(out.slice(-2).join('/').toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}

/** Thymer's file-name sanitiser for titles (Hs in its export code) */
export function sanitizeTitle(s: string): string {
  return (
    s
      .normalize('NFKC')
      .replace(/[\x00-\x1f\x7f]+/g, '')
      .replace(/[/\\:*?"<>|]+/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s.]+/, '')
      .replace(/[\s.]+$/, '') || 'Untitled'
  );
}

const normLabel = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, ' ').trim();

function time(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : undefined;
}

/** parse + plan + apply in one go (CLI, tests) */
export async function importThymer(ws: Workspace, input: Uint8Array | ExportEntry[], opts: ApplyOptions = {}): Promise<ImportReport> {
  const exp = await readThymerExport(input);
  return applyThymerImport(ws, planThymerImport(ws, exp), opts);
}
