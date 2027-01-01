// Logseq → Sage import. Pure and isomorphic, like the Thymer importer.
//
// Input is a Logseq graph (the file-based kind): its folder, or a ZIP of it.
//
//   <Graph>/logseq/config.edn         settings; the importer reads the journal title and file name
//                                      formats, the file name format, and the pages/journals folders
//   <Graph>/pages/<title>.md           one page per file (namespaces as a___b.md, or a%2Fb.md in older graphs)
//   <Graph>/journals/2026_10_29.md     journal days
//   <Graph>/assets/<file>              attachments, linked as ../assets/<file>
//   <Graph>/whiteboards, draws         whiteboards and drawings (not imported)
//
// A page is an outline: `- ` bullets indented with tabs or spaces, a block's further lines indented
// under its text. Page properties are the `key:: value` lines at the top; block properties the
// ones under a block's first line (`id::` names the block for ((references)), `collapsed::` folds it).
//
// How it maps:
//   - every page goes into one collection named after the graph, and page properties become its
//     properties (types inferred from the values); `tags::` a tag property, `alias::` the other
//     names links may use, namespaces (a/b) sub-pages of their parent;
//   - journals become journal days, and links to a day (`[[Oct 29th, 2026]]`) dates;
//   - TODO/LATER, DOING/NOW, WAITING, DONE and CANCELED become task flags, priority A Important,
//     SCHEDULED puts the task on that journal day, DEADLINE becomes its due date, and LOGBOOK
//     clocks become the task's time in progress;
//   - [[links]], #tags, ((references)), {{embed}}, ^^highlights^^, quotes, callouts, code, images and
//     attachments come across; simple {{query}}s are translated to Sage's query language.
//
// Ids are lsqc_/lsqp_/lsqb_ + the block's id:: uuid, or a hash of the graph, the page title and the
// block's position, so re-importing the graph updates what was imported.
import type { ID, TaskStatus } from '../types';
import type { Workspace } from '../workspace';
import {
  applyImport,
  asBytes,
  asText,
  baseName,
  chipSeparator,
  claimTitles,
  cleanEntries,
  dateReader,
  escapePlain,
  hash,
  parentDir,
  parseFrontmatter,
  readEntries,
  safeDecode,
  splitCommas,
  summarize,
  type ApplyOptions,
  type ExportEntry,
  type ImportPlan,
  type ImportReport,
  type PlanBlock,
  type PlanCollection,
  type PlanPage,
} from './common';
import { parseDocument } from './document';
import { Attachments, caption, docToBlocks, looksLikeImage, notesViews, planFields, plural, reporter, type PropPage, type Report } from './notes';

/** a bullet: its lines (bullet and indentation removed), and the bullets under it */
export interface LogseqBlock {
  lines: string[];
  children: LogseqBlock[];
  line: number;
}

/** text outside any bullet (Markdown written by hand, or by another app) */
export interface LogseqProse {
  prose: string[];
  line: number;
}

export interface LogseqPage {
  path: string;
  /** file name without .md */
  base: string;
  journal: boolean;
  /** page properties, in file order */
  props: [string, string][];
  blocks: (LogseqBlock | LogseqProse)[];
  modified?: number;
}

export interface LogseqConfig {
  journalTitle: string;
  journalFile: string;
  tripleLowbar: boolean;
  pagesDir: string;
  journalsDir: string;
}

export interface LogseqGraph {
  name: string;
  config: LogseqConfig;
  pages: LogseqPage[];
  files: Map<string, Uint8Array>;
  skipped: { whiteboards: number; drawings: number; org: number; css: boolean };
}

const NOT_ZIP = 'This is not a ZIP file. Choose a ZIP of your Logseq graph, or the graph’s folder.';

export async function readLogseqGraph(input: Uint8Array | ExportEntry[]): Promise<LogseqGraph> {
  return parseLogseqGraph(await readEntries(input, NOT_ZIP));
}

const PROP = /^([A-Za-z0-9_][\w\-/.?*!]*)::(?:[ \t]+(.*)|[ \t]*)$/;
const BULLET = /^([ \t]*)-(?:[ \t]+(.*)|[ \t]*)$/;

export function parseLogseqGraph(entries: ExportEntry[]): LogseqGraph {
  const clean = cleanEntries(entries).filter((e) => !/(^|\/)logseq\/(?:bak|version-files|\.recycle)\//.test(e.path));
  // the graph is the folder holding logseq/config.edn, or else the one holding pages/ or journals/
  const cfgEntry = clean.find((e) => /(^|\/)logseq\/config\.edn$/.test(e.path));
  const config = readConfig(cfgEntry ? asText(cfgEntry.data) : '');
  let root = '';
  if (cfgEntry) root = parentDir(parentDir(cfgEntry.path));
  else {
    const dirs = [config.pagesDir, config.journalsDir];
    const hit = clean
      .filter((e) => /\.md$/i.test(e.path) && dirs.some((d) => (e.path.split('/').slice(-2, -1)[0] ?? '') === d))
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0];
    if (hit) root = parentDir(parentDir(hit.path));
  }
  const prefix = root ? root + '/' : '';
  const pages: LogseqPage[] = [];
  const files = new Map<string, Uint8Array>();
  const skipped = { whiteboards: 0, drawings: 0, org: 0, css: false };
  for (const e of clean) {
    if (!e.path.startsWith(prefix)) continue;
    const r = e.path.slice(prefix.length);
    const top = r.split('/')[0];
    if (top === 'logseq') {
      if (/^logseq\/custom\.css$/.test(r) && asText(e.data).trim()) skipped.css = true;
      continue;
    }
    if (top === 'whiteboards') {
      skipped.whiteboards++;
      continue;
    }
    if (top === 'draws') {
      skipped.drawings++;
      continue;
    }
    const isPage = top === config.pagesDir || top === config.journalsDir;
    if (isPage && /\.org$/i.test(r)) {
      skipped.org++;
      continue;
    }
    if (isPage && /\.md$/i.test(r)) {
      pages.push({ ...parseLogseqPage(asText(e.data)), path: r, base: baseName(r).replace(/\.md$/i, ''), journal: top === config.journalsDir, modified: e.modified });
      continue;
    }
    if (!isPage) files.set(r, asBytes(e.data));
  }
  return { name: baseName(root) || 'Logseq', config, pages, files, skipped };
}

/** the few settings the importer needs, read from config.edn without a full EDN parser */
function readConfig(edn: string): LogseqConfig {
  // drop ;; comments so commented-out settings don't count
  const src = edn.replace(/(^|[^"\\]);[^\n]*/g, '$1');
  const str = (key: string) => new RegExp(`:${key.replace(/[/.?]/g, '\\$&')}\\s+"([^"]*)"`).exec(src)?.[1];
  return {
    journalTitle: str('journal/page-title-format') ?? 'MMM do, yyyy',
    journalFile: str('journal/file-name-format') ?? 'yyyy_MM_dd',
    tripleLowbar: /:file\/name-format\s+:triple-lowbar/.test(src),
    pagesDir: str('pages-directory') ?? 'pages',
    journalsDir: str('journals-directory') ?? 'journals',
  };
}

export function parseLogseqPage(src: string): Pick<LogseqPage, 'props' | 'blocks'> {
  const lines = src.split('\n');
  const { entries, end } = parseFrontmatter(lines);
  const props: [string, string][] = entries.map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]);
  let i = end;
  // page properties: the unbulleted key:: value lines at the top
  for (; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const m = PROP.exec(lines[i]);
    if (!m) break;
    props.push([m[1], (m[2] ?? '').trim()]);
  }
  const roots: (LogseqBlock | LogseqProse)[] = [];
  const stack: { col: number; node: LogseqBlock }[] = [];
  let prose: LogseqProse | null = null;
  while (i < lines.length) {
    const line = lines[i];
    const b = BULLET.exec(line);
    if (!b) {
      if (line.trim() || prose) {
        // text outside a bullet ends the outline above it
        if (!prose) roots.push((prose = { prose: [], line: i + 1 }));
        prose.prose.push(line);
        stack.length = 0;
      }
      i++;
      continue;
    }
    prose = null;
    const indent = b[1];
    const col = columns(indent);
    const node: LogseqBlock = { lines: [b[2] ?? ''], children: [], line: i + 1 };
    let fence = isFence(node.lines[0]) && !closesOnSameLine(node.lines[0]);
    let j = i + 1;
    // the block's further lines: indented past its bullet (or anything inside a code fence)
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (!fence && (BULLET.test(l) || (l.trim() && columns(/^[ \t]*/.exec(l)![0]) <= col))) break;
      let t = l.startsWith(indent) ? l.slice(indent.length) : l.replace(/^[ \t]+/, '');
      t = t.replace(/^ {1,2}|^\t/, '');
      if (isFence(t)) fence = !fence;
      node.lines.push(t);
    }
    while (node.lines.length > 1 && !node.lines[node.lines.length - 1].trim()) node.lines.pop();
    while (stack.length && stack[stack.length - 1].col >= col) stack.pop();
    (stack.length ? stack[stack.length - 1].node.children : roots).push(node);
    stack.push({ col, node });
    i = j;
  }
  // a first block that holds only properties is the page's properties
  const first = roots[0];
  if (!props.length && first && 'lines' in first && !first.children.length && first.lines.every((l) => PROP.test(l.trim()))) {
    for (const l of first.lines) {
      const m = PROP.exec(l.trim())!;
      props.push([m[1], (m[2] ?? '').trim()]);
    }
    roots.shift();
  }
  return { props, blocks: roots };
}

const columns = (ws: string) => {
  let n = 0;
  for (const c of ws) n = c === '\t' ? n + 4 - (n % 4) : n + 1;
  return n;
};
const BEGIN = /^\s*#\+BEGIN_(\w+)(?:[ \t]+(.*))?$/i;
const isFence = (s: string) => /^\s*(```|~~~)/.test(s);
const closesOnSameLine = (s: string) => /^\s*(```|~~~).*\1\s*$/.test(s.trim()) && s.trim().length > 6;

// ---------------------------------------------------------------- planning

const PAGE = 'lsqp_';
const BLOCK = 'lsqb_';
const COLL = 'lsqc_';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** page properties that are Logseq's own settings, not data */
const PAGE_SETTINGS = new Set(['title', 'alias', 'icon', 'filters', 'public', 'collapsed', 'exclude-from-graph-view', 'id']);
/** block properties that Sage reads (or that only matter to Logseq) rather than showing */
const BLOCK_SETTINGS = new Set(['id', 'collapsed', 'heading', 'background-color', 'logseq.order-list-type', 'ls-type', 'hl-type', 'hl-page', 'hl-stamp', 'hl-color', 'hl-value', 'query-table', 'query-properties', 'query-sort-by', 'query-sort-desc', 'card-last-interval', 'card-repeats', 'card-ease-factor', 'card-next-schedule', 'card-last-reviewed', 'card-last-score']);
const MARKERS: Record<string, TaskStatus> = {
  TODO: 'todo',
  LATER: 'todo',
  DOING: 'inprogress',
  NOW: 'inprogress',
  'IN-PROGRESS': 'inprogress',
  STARTED: 'inprogress',
  WAITING: 'waiting',
  WAIT: 'waiting',
  DONE: 'done',
  CANCELED: 'canceled',
  CANCELLED: 'canceled',
};
const MARKER = new RegExp(`^(${Object.keys(MARKERS).join('|')})(?=\\s|$)\\s*`);

export function planLogseqImport(ws: Workspace, graph: LogseqGraph): ImportPlan {
  const { issues, warn, info } = reporter();
  const files = new Attachments(graph.files);
  const gkey = graph.name.toLowerCase();
  const pid = (title: string) => PAGE + 'h' + hash(gkey + '|' + title.toLowerCase());
  const principal = ws.principal;
  /** the id Workspace.journal gives the importer's day: journal days are written to it */
  const journalId = (date: string) => ws.store.journalPage(date, principal)?.id ?? 'j' + date.replace(/-/g, '') + '_' + principal.replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const journalDay = dateReader(graph.config.journalTitle, 'date-fns');
  const journalFile = dateReader(graph.config.journalFile, 'date-fns');

  if (!graph.pages.length) warn('parse', 'No pages found. Choose your Logseq graph’s folder (the one with pages/ and journals/ in it), or a ZIP of it.');
  if (graph.skipped.org) warn('org-mode', `${plural(graph.skipped.org, 'page is', 'pages are')} written in Org mode, which the importer doesn’t read`);
  if (graph.skipped.whiteboards) info('not-imported', `${plural(graph.skipped.whiteboards, 'whiteboard wasn’t', 'whiteboards weren’t')} imported (Sage has no whiteboards)`);
  if (graph.skipped.drawings) info('not-imported', `${plural(graph.skipped.drawings, 'Excalidraw drawing wasn’t', 'Excalidraw drawings weren’t')} imported`);
  if (graph.skipped.css) info('app-css', 'logseq/custom.css wasn’t applied (Settings → Appearance takes CSS for Sage)');

  const coll: PlanCollection = { id: COLL + 'h' + hash(gkey), journal: false, name: graph.name, icon: 'ti-hierarchy-2', description: null, itemName: null, fields: [], views: notesViews('lsq_'), related: null, sidebar: { display: 'subpages', sortFieldId: 'title', sortDir: 'asc' }, source: graph.config.pagesDir };
  if (!ws.store.collections.get(coll.id) && ws.store.liveCollections().some((x) => x.name.toLowerCase() === coll.name.toLowerCase()))
    info('collection-name', `A collection called “${coll.name}” already exists; the Logseq one is imported next to it`, coll.name);
  const journal: PlanCollection = { id: ws.store.journalCollection()?.id ?? 'journal', journal: true, name: 'Journal', icon: 'ti-calendar-event', description: null, itemName: null, fields: [], views: [], related: null, sidebar: null, source: graph.config.journalsDir };

  // ---- titles. A file name is the title with / as ___ (or %2F, or . in the oldest graphs); title:: wins.
  const linked = new Set<string>(); // lower-case titles that some link names
  const scan = (s: string) => {
    for (const m of s.matchAll(/\[\[([^\]]+)\]\]|(?:^|[\s,(])#([^\s#,;!?"'()[\]{}]+)/g)) linked.add((m[1] ?? m[2]).trim().toLowerCase());
  };
  const walkBlocks = (bs: (LogseqBlock | LogseqProse)[], fn: (l: string) => void) => {
    for (const b of bs) {
      if ('prose' in b) b.prose.forEach(fn);
      else {
        b.lines.forEach(fn);
        walkBlocks(b.children, fn);
      }
    }
  };
  for (const p of graph.pages) {
    walkBlocks(p.blocks, scan);
    p.props.forEach(([, v]) => scan(v));
  }
  const fileTitle = (base: string) => {
    if (graph.config.tripleLowbar || base.includes('___')) return safeDecode(base.replace(/___/g, '/'));
    const decoded = safeDecode(base);
    const dotted = decoded.replace(/\./g, '/');
    return dotted !== decoded && linked.has(dotted.toLowerCase()) ? dotted : decoded;
  };

  interface Meta extends PropPage {
    page: LogseqPage | null;
    id: ID;
    key: string;
    title: string;
    journalDate: string | null;
    aliases: string[];
    parent?: ID;
  }
  const metas: Meta[] = [];
  const byTitle = new Map<string, Meta>();
  for (const p of graph.pages) {
    const date = p.journal ? journalFile(p.base) : null;
    if (p.journal && !date) warn('parse', `“${p.base}” is in the journals folder but its name isn’t a date in the graph’s format (${graph.config.journalFile}); it became a page`, p.path);
    const titleProp = p.props.find(([k]) => k.toLowerCase() === 'title')?.[1];
    const title = date ?? (titleProp ? stripRef(titleProp) : fileTitle(p.base));
    const props = new Map<string, string[]>();
    const aliases: string[] = [];
    for (const [k, v] of p.props) {
      const lk = k.toLowerCase();
      if (lk === 'alias') aliases.push(...splitCommas(v).map(stripRef));
      else if (lk === 'icon') info('page-icon', `Page icons (${v}) weren’t kept: Sage’s icons come from its own icon set`, p.path);
      if (PAGE_SETTINGS.has(lk) || !v.trim()) continue;
      const parts = splitCommas(v);
      // a list of links (or tags::), or one value
      props.set(k, lk === 'tags' || parts.every((x) => /^(?:#?\[\[[^\]]+\]\]|#\S+)$/.test(x)) ? parts : [v.trim()]);
    }
    const key = date ? 'journal:' + date : title.toLowerCase();
    if (byTitle.has(key)) {
      warn('parse', `Two files are both the page “${title}”; only the first was imported`, p.path);
      continue;
    }
    const m: Meta = { page: p, id: date ? 'journal:' + date : pid(title), key, title, journalDate: date, props, aliases };
    metas.push(m);
    byTitle.set(key, m);
  }
  // namespaces: a/b is a sub-page of a, which Logseq shows even when it has no file
  for (const m of [...metas]) {
    if (m.journalDate || !m.title.includes('/')) continue;
    let child = m;
    for (let t = parentTitle(m.title); t; t = parentTitle(t)) {
      let parent = byTitle.get(t.toLowerCase());
      if (!parent) {
        parent = { page: null, id: pid(t), key: t.toLowerCase(), title: t, journalDate: null, props: new Map(), aliases: [] };
        metas.push(parent);
        byTitle.set(parent.key, parent);
      }
      child.parent = parent.id;
      if (parent.parent || !parent.title.includes('/')) break;
      child = parent;
    }
  }
  const byAlias = new Map<string, Meta>();
  for (const m of metas) for (const a of m.aliases) if (!byTitle.has(a.toLowerCase())) byAlias.set(a.toLowerCase(), m);
  const aliasCount = byAlias.size;
  if (aliasCount) info('alias', `${plural(aliasCount, 'alias', 'aliases')}: links that use one now name the page, with the alias as their label`);

  // titles must be unique in Sage; the original title is what links in the graph use
  const named = metas.filter((m) => !m.journalDate).sort((a, b) => a.title.localeCompare(b.title));
  const original = new Map(named.map((m) => [m, m.title]));
  const claims = named.map((m) => ({ title: m.title, collectionName: coll.name, where: m.page?.path ?? m.title }));
  claimTitles(ws, claims, new Set(metas.map((m) => m.id)), info);
  named.forEach((m, i) => (m.title = claims[i].title));

  // ---- block ids: id:: names a block for good; other blocks are numbered within their page
  const knownIds = new Set<string>();
  for (const p of graph.pages)
    walkBlocks(p.blocks, (l) => {
      const m = /^id::\s*(\S+)\s*$/.exec(l.trim());
      if (m && UUID.test(m[1])) knownIds.add(m[1].toLowerCase());
    });

  // ---- text
  let links = 0;
  const resolve = (t: string) => byTitle.get(t.trim().toLowerCase()) ?? byAlias.get(t.trim().toLowerCase());
  /** a [[link]] as Sage text: a date for a journal day, the page's (Sage) title otherwise */
  const pageRef = (written: string, label?: string): string => {
    const t = written.trim();
    const m = journalDay(t) ? undefined : resolve(t);
    const day = journalDay(t) ?? (!m && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null);
    links++;
    if (day) return '@' + day;
    if (!m) return label ? `[[${t}|${label}]]` : `[[${t}]]`;
    if (m.journalDate) return '@' + m.journalDate;
    const shown = label ?? t;
    return shown.toLowerCase() === m.title.toLowerCase() ? `[[${m.title}]]` : `[[${m.title}|${shown}]]`;
  };
  const blockRef = (uuid: string, where: string) => {
    if (knownIds.has(uuid.toLowerCase())) {
      links++;
      return `((${BLOCK}${uuid.toLowerCase()}))`;
    }
    warn('ref-missing', 'A reference points to a block that isn’t in the graph', where);
    return '(reference not in export)';
  };
  const INLINE = new RegExp(
    [
      String.raw`\{\{([\w-]+)[ \t]*((?:[^{}]|\{[^{}]*\})*?)\}\}`, // 1 name, 2 arg: {{macro arg}}
      String.raw`\[((?:[^\]\\\n]|\\.)*)\]\(\[\[([^\]\n]+)\]\]\)`, // 3 label, 4 title: [label]([[page]])
      String.raw`\[((?:[^\]\\\n]|\\.)*)\]\(\(\(([0-9a-fA-F-]{36})\)\)\)`, // 5 label, 6 uuid: [label](((uuid)))
      String.raw`#\[\[([^\]\n]+)\]\]`, // 7: #[[tag]]
      String.raw`\[\[([^\]\n]+)\]\]`, // 8: [[page]]
      String.raw`\(\(([0-9a-fA-F-]{36})\)\)`, // 9: ((uuid))
      String.raw`(!?)\[((?:[^\]\\\n]|\\.)*)\]\(([^()\n]+|[^()\n]*\([^()\n]*\)[^()\n]*)\)(?:\{[^}\n]*\})?`, // 10 !, 11 label, 12 target: links and images (Logseq writes spaces in asset paths)
      String.raw`\^\^([^\^\n]+)\^\^`, // 13: ^^highlight^^
      String.raw`(?<=^|[\s,(])#(?!\+)([^\s#,;!?"'()[\]{}]+)`, // 14: #tag (not #+BEGIN_…)
      String.raw`(\`[^\`\n]*\`)`, // 15: \`code\`, kept as written (a link's label may hold code, so it isn't split out first)
    ].join('|'),
    'g',
  );
  const convert = (src: string, page: Meta, where: string): string => plain(src, page, where);
  const plain = (src: string, page: Meta, where: string): string => {
    let out = '';
    let last = 0;
    for (const x of src.matchAll(INLINE)) {
      out += escapePlain(src.slice(last, x.index), out);
      last = x.index! + x[0].length;
      let t: string;
      if (x[15] !== undefined) {
        out += x[15];
        continue;
      }
      if (x[1] !== undefined) t = macro(x[1].toLowerCase(), x[2].trim(), page, where);
      else if (x[4] !== undefined) t = pageRef(x[4], x[3]);
      else if (x[6] !== undefined) {
        if (x[5]) info('link-label', 'Block references show the line they point to, so their labels were left out', where);
        t = blockRef(x[6], where);
      } else if (x[7] !== undefined) t = tag(x[7]);
      else if (x[8] !== undefined) t = pageRef(x[8]);
      else if (x[9] !== undefined) t = blockRef(x[9], where);
      else if (x[12] !== undefined) t = link(x[10] === '!', x[11], x[12], page, where);
      else if (x[13] !== undefined) t = `==${x[13]}==`;
      else t = tag(x[14].replace(/\.+$/, '')) + x[14].slice(x[14].replace(/\.+$/, '').length);
      out += t.startsWith('@') ? chipSeparator(out) + t : t;
    }
    return out + escapePlain(src.slice(last), out);
  };
  const tag = (name: string): string => {
    const day = journalDay(name);
    if (day) return '@' + day;
    const m = resolve(name);
    const t = m && !m.journalDate && m.title.toLowerCase() !== name.toLowerCase() ? m.title : name;
    return /^[\p{L}\p{N}_][\p{L}\p{N}_/-]*$/u.test(t) && !/^\d+$/.test(t) ? '#' + t : `#[[${t}]]`;
  };
  const link = (image: boolean, label: string, target: string, page: Meta, where: string): string => {
    // an image inside text is a link: Sage shows images as blocks of their own
    if (/^[a-z][\w+.-]*:/i.test(target)) return `[${label || (image ? 'image' : target)}](${target})`;
    const dir = page.page ? parentDir(page.page.path) : '';
    const f = files.find(target, dir);
    if (f) return `[${label || baseName(f)}](${files.url(f)})`;
    if (/\.md$/i.test(target)) {
      const t = fileTitle(baseName(safeDecode(target)).replace(/\.md$/i, ''));
      return pageRef(t, label || undefined);
    }
    warn('file-missing', `“${label || target}” links to ${target}, which isn’t in the graph`, where);
    return label || target;
  };
  const macro = (name: string, arg: string, page: Meta, where: string): string => {
    switch (name) {
      case 'embed': {
        const inner = plain(arg, page, where);
        if (inner.startsWith('@')) return `{{embed [[${inner.slice(1)}]]}}`;
        return `{{embed ${inner}}}`;
      }
      case 'query': {
        // Logseq's [[page]] in a query matches blocks on the page as well as those linking to it, as
        // Sage's @backref does (by id: the page's id is known before it's written)
        const q = translateQuery(arg, (t) => {
          const day = journalDay(t) ?? resolve(t)?.journalDate;
          if (day) return `(@backref=${journalId(day)} or @date=${day})`;
          const target = resolve(t);
          return target ? `@backref=${target.id}` : `@linkto=${JSON.stringify(t)}`;
        });
        if (q) {
          info('query-translated', `{{query ${arg}}} became {{query ${q}}}`, where);
          return `{{query ${q}}}`;
        }
        warn('query', `{{query ${arg}}} uses parts of Logseq’s query language Sage doesn’t have; it was kept as code`, where);
        return '`{{query ' + arg.replace(/`/g, '') + '}}`';
      }
      case 'youtube':
      case 'video':
      case 'vimeo':
      case 'bilibili': {
        const url = arg.replace(/^\[\[|\]\]$/g, '').trim();
        if (/youtu\.?be/.test(url)) return `{{youtube ${url}}}`;
        info('media', 'Embedded media other than YouTube became links', where);
        return url;
      }
      case 'tweet':
      case 'twitter':
        info('media', 'Embedded media other than YouTube became links', where);
        return arg.replace(/^\[\[|\]\]$/g, '').trim();
      case 'cloze':
        return plain(arg, page, where);
      default:
        info('macro', `{{${name}}} is a Logseq macro Sage doesn’t have; it was kept as text`, where);
        return escapePlain(`{{${name}${arg ? ' ' + arg : ''}}}`, '');
    }
  };

  /** a code fence, or a #+BEGIN_X … #+END_X block, starting at line `at`: the block it becomes, and its last line */
  const special = (lines: string[], at: number, m: Meta, w: string): { block: Partial<PlanBlock>; close: number } => {
    const fence = /^\s*(```|~~~)([^\s`]*)/.exec(lines[at]);
    if (fence) {
      const close = lines.findIndex((l, k) => k > at && l.trim().startsWith(fence[1]));
      const end = close < 0 ? lines.length : close;
      return { block: { type: 'code', text: lines.slice(at + 1, end).join('\n'), lang: fence[2] || null }, close: end };
    }
    const [, kindRaw, args] = BEGIN.exec(lines[at])!;
    const kind = kindRaw.toUpperCase();
    const close = lines.findIndex((l, k) => k > at && new RegExp(`^\\s*#\\+END_${kindRaw}\\s*$`, 'i').test(l));
    const end = close < 0 ? lines.length : close;
    const inner = lines.slice(at + 1, end).join('\n').replace(/^\n+|\n+$/g, '');
    const page = (text: string) => convert(text, m, w);
    if (kind === 'QUOTE') return { block: { type: 'quote', text: page(inner) }, close: end };
    if (kind === 'SRC' || kind === 'EXAMPLE' || kind === 'EXPORT') return { block: { type: 'code', text: inner, lang: args?.trim().split(/\s/)[0] || null }, close: end };
    if (kind === 'QUERY') {
      warn('query', 'Advanced queries (#+BEGIN_QUERY) are Datalog, which Sage doesn’t run; kept as code', w);
      return { block: { type: 'code', text: inner, lang: 'clojure' }, close: end };
    }
    if (['NOTE', 'TIP', 'INFO', 'IMPORTANT', 'PINNED'].includes(kind)) return { block: { type: 'callout', lang: 'note', text: page(inner) }, close: end };
    if (['WARNING', 'CAUTION', 'DANGER'].includes(kind)) return { block: { type: 'callout', lang: 'warning', text: page(inner) }, close: end };
    return { block: { type: 'text', text: page(inner) }, close: end };
  };

  // ---- blocks
  const convertPage = (m: Meta): PlanBlock[] => {
    const p = m.page!;
    let seq = 0;
    const nextId = (uuid?: string) => {
      seq++;
      return uuid ? BLOCK + uuid.toLowerCase() : BLOCK + 'h' + hash(gkey + '|' + m.key + '|' + seq);
    };
    const where = (line: number) => `${p.path}:${line}`;
    const many = (bs: (LogseqBlock | LogseqProse)[]): PlanBlock[] => bs.flatMap((b) => ('prose' in b ? prose(b) : one(b)));
    const prose = (b: LogseqProse): PlanBlock[] => {
      // key:: value lines right under a heading or a paragraph's first line are that block's properties
      const kept: string[] = [];
      const fileLine: number[] = []; // kept line → line in the file
      const propsAt = new Map<number, [string, string][]>(); // kept line (1-based) → properties
      let owner = 0;
      let fence = false;
      b.prose.forEach((l, k) => {
        if (isFence(l)) fence = !fence;
        const p = fence || !owner ? null : PROP.exec(l.trim());
        if (p) {
          propsAt.set(owner, [...(propsAt.get(owner) ?? []), [p[1], (p[2] ?? '').trim()]]);
          return;
        }
        kept.push(l);
        fileLine.push(b.line + k);
        owner = l.trim() ? kept.length : 0;
      });
      const at = (line: number) => where(fileLine[line - 1] ?? b.line);
      return docToBlocks(parseDocument(kept), {
        id: (n) => {
          const props = propsAt.get(n.line) ?? [];
          const uuid = props.find(([k, v]) => k.toLowerCase() === 'id' && UUID.test(v))?.[1];
          if (props.some(([k]) => !BLOCK_SETTINGS.has(k.toLowerCase()))) info('block-props', 'Properties of headings and paragraphs outside bullets were left out', at(n.line));
          return nextId(uuid);
        },
        text: (s, line) => convert(s, m, at(line)),
        embed: (s, line) => embed(s, m, at(line)),
        status: () => 'todo',
        where: at,
        info,
      });
    };
    const one = (b: LogseqBlock): PlanBlock[] => {
      const w = where(b.line);
      const c = readBlock(b.lines, w, info);
      const block: PlanBlock = { id: nextId(c.uuid), type: 'text', text: '', children: [] };
      if (c.collapsed) block.collapsed = true;
      // The block's lines in pieces: text, and the parts Sage keeps as blocks of their own (code fences,
      // #+BEGIN … #+END blocks, lines that are only an image or an attachment). The first piece is this
      // block; the others go under it, in order.
      const pieces: ({ lines: string[] } | { block: Partial<PlanBlock> })[] = [];
      for (let k = 0; k < c.lines.length; k++) {
        const l = c.lines[k];
        if (isFence(l) || BEGIN.test(l)) {
          const sp = special(c.lines, k, m, w);
          pieces.push({ block: sp.block });
          k = sp.close;
          continue;
        }
        const e = l.trim() ? embed(l.trim(), m, w) : null;
        if (e) {
          pieces.push({ block: e });
          continue;
        }
        const last = pieces[pieces.length - 1];
        if (last && 'lines' in last) last.lines.push(l);
        else pieces.push({ lines: [l] });
      }
      const [first, ...rest] = pieces.filter((x) => 'block' in x || x.lines.some((l) => l.trim()));
      let lines: string[] = [];
      if (first && 'block' in first) Object.assign(block, first.block);
      else if (first) lines = first.lines;
      /** pieces that become blocks of their own, under this one */
      const extra: PlanBlock[] = rest.map((x) => ('block' in x ? { id: '', type: 'text', text: '', ...x.block, children: [] } : { id: '', type: 'text', text: convert(x.lines.join('\n').trim(), m, w), children: [] }));
      if (lines.length) {
        if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines.join('\n'))) block.type = 'divider';
        else if (lines.every((l) => /^>/.test(l))) Object.assign(block, { type: 'quote', text: convert(lines.map((l) => l.replace(/^> ?/, '')).join('\n'), m, w) });
        else {
          let text = lines.join('\n');
          let level: number | null = null;
          const h = /^(#{1,6})\s+/.exec(text);
          if (h) {
            level = h[1].length;
            text = text.slice(h[0].length);
          }
          const mk = MARKER.exec(text);
          let status: TaskStatus | null = null;
          if (mk) {
            status = MARKERS[mk[1]];
            text = text.slice(mk[0].length);
          }
          const pr = /^\[#([A-Ca-c])\]\s*/.exec(text);
          if (pr) {
            text = text.slice(pr[0].length);
            const p = pr[1].toUpperCase();
            if (p === 'A' && status === 'todo') status = 'important';
            else info('priority', p === 'A' ? 'Priority A was left out of a task that isn’t a plain to-do (Sage marks only open to-dos as Important)' : `Priority ${p} was left out (Sage marks only urgent tasks, as Important)`, w);
          }
          block.text = convert(text, m, w);
          if (status) Object.assign(block, { type: 'task', status });
          else if (level) Object.assign(block, { type: 'heading', level });
        }
      }
      if (c.heading && block.type === 'text') Object.assign(block, { type: 'heading', level: c.heading });
      if (c.numbered && block.type === 'text') block.type = 'numbered';
      // DEADLINE is the due date; SCHEDULED puts a task on that day (other blocks get the date in their text)
      const dates: string[] = [];
      if (c.deadline) dates.push(c.deadline);
      if (c.scheduled) {
        if (block.type === 'task') block.scheduled = [c.scheduled.slice(0, 10)];
        else dates.push(c.scheduled);
      }
      if (dates.length && block.type !== 'code') block.text = [block.text, ...dates.map((d) => '@' + d)].filter(Boolean).join(' ');
      if (block.type === 'task' && c.clocks.length) {
        block.timeLog = c.clocks;
        const lastEnd = c.clocks[c.clocks.length - 1][1];
        if ((block.status === 'done' || block.status === 'canceled') && lastEnd) block.closedAt = lastEnd;
      }
      if (block.type === 'task' && (block.status === 'done' || block.status === 'canceled') && c.closed && !block.closedAt) block.closedAt = c.closed;
      // properties Sage has no place for stay visible, as they read in Logseq
      if (c.props.length) {
        if (block.type === 'code' || block.type === 'divider' || block.type === 'image' || block.type === 'file') info('block-props', 'Properties of code blocks, dividers and attachments were left out', w);
        else {
          block.text = [block.text, ...c.props.map(([k, v]) => `${k}:: ${convert(v, m, w)}`)].filter(Boolean).join('\n');
          info('block-props', 'Block properties were kept as text lines (key:: value)', w);
        }
      }
      for (const x of extra) block.children.push({ ...x, id: nextId() });
      block.children.push(...many(b.children));
      // an empty bullet is the place Logseq leaves for typing, not content
      if (block.type === 'text' && !block.text.trim() && !block.children.length && !c.uuid) return [];
      return [block];
    };
    let blocks = many(p.blocks);
    // a page that starts with its own title as a heading: the page title already says it
    const first = blocks[0];
    if (first?.type === 'heading' && first.level === 1 && first.text.trim().toLowerCase() === (original.get(m) ?? m.title).toLowerCase()) blocks = [...first.children, ...blocks.slice(1)];
    return blocks;
  };
  /** a block that is only an image or an attachment */
  const embed = (src: string, m: Meta, where: string): Partial<PlanBlock> | null => {
    const x = /^(!?)\[([^\]]*)\]\(([^()\n]+)\)(?:\{[^}\n]*\})?$/.exec(src);
    if (!x) return null;
    const [, bang, label, target] = x;
    if (/^https?:/i.test(target)) return bang ? { type: 'image', text: caption(label), url: target } : null;
    const f = files.find(target, m.page ? parentDir(m.page.path) : '');
    if (!f) {
      if (!/\.md$/i.test(target) && /^\.\.\/|^assets\//.test(target)) {
        warn('file-missing', `Attachment ${baseName(target)} isn’t in the graph`, where);
        return { type: 'text', text: `(missing file: ${label || baseName(target)})` };
      }
      return null;
    }
    return looksLikeImage(f) ? { type: 'image', text: caption(label), url: files.url(f) } : { type: 'file', text: label || baseName(f), url: files.url(f) };
  };

  // ---- properties
  const propsOf = planFields(coll, metas.filter((m) => !m.journalDate), {
    prefix: 'lsq_',
    page: (t) => {
      const m = resolve(stripRef(t));
      return m && !m.journalDate ? m.id : undefined;
    },
    date: (s) => journalDay(s),
    tags: (k) => k === 'tags',
    info,
  });
  for (const m of metas.filter((x) => x.journalDate && x.props.size)) info('carried-over', `Properties of the journal day ${m.journalDate} were kept on the day as carried-over properties`, m.page?.path);

  // ---- assemble
  const out: PlanPage[] = [];
  for (const m of metas) {
    const props = m.journalDate ? Object.fromEntries([...m.props].map(([k, v]) => [k, v.length === 1 ? v[0] : v])) : (propsOf.get(m) ?? {});
    out.push({
      id: m.journalDate ? journalId(m.journalDate) : m.id,
      key: m.key,
      path: m.page?.path ?? m.title,
      collectionId: m.journalDate ? journal.id : coll.id,
      title: m.title,
      icon: null,
      banner: null,
      parentId: m.parent ?? null,
      props,
      journalDate: m.journalDate,
      journalUser: m.journalDate ? principal : null,
      createdAt: m.page?.modified,
      updatedAt: m.page?.modified,
      blocks: m.page ? convertPage(m) : [],
    });
  }
  const colls = [coll, ...(metas.some((m) => m.journalDate) ? [journal] : [])];
  return {
    source: 'logseq',
    blockPrefix: BLOCK,
    workspace: graph.name,
    collections: colls,
    pages: out,
    files: files.used,
    issues,
    summary: summarize(colls, out, links, files.used.size),
  };
}

interface BlockContent {
  lines: string[];
  props: [string, string][];
  uuid?: string;
  collapsed: boolean;
  heading: number | null;
  numbered: boolean;
  scheduled?: string;
  deadline?: string;
  clocks: [number, number | null][];
  /** when the task was done or canceled, from older Logseq's marker timestamps */
  closed?: number;
}

/** a block's lines without its properties, drawers, SCHEDULED and DEADLINE, which say things about it */
function readBlock(lines: string[], where: string, info: Report): BlockContent {
  const c: BlockContent = { lines: [], props: [], collapsed: false, heading: null, numbered: false, clocks: [] };
  let fence = false;
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    const t = l.trim();
    if (isFence(l) && !(k === 0 && closesOnSameLine(l))) fence = !fence;
    if (fence || isFence(l)) {
      c.lines.push(l);
      continue;
    }
    if (t === ':LOGBOOK:' || t === ':PROPERTIES:') {
      const end = lines.findIndex((x, j) => j > k && x.trim() === ':END:');
      const body = lines.slice(k + 1, end < 0 ? undefined : end);
      if (t === ':LOGBOOK:') for (const x of body) {
        const clock = /^CLOCK:\s*\[([^\]]+)\](?:--\[([^\]]+)\])?/.exec(x.trim());
        const start = clock && orgTime(clock[1]);
        if (start) c.clocks.push([start, clock[2] ? (orgTime(clock[2]) ?? null) : null]);
      }
      else for (const x of body) {
        const p = /^:([\w-]+):\s*(.*)$/.exec(x.trim());
        if (p) c.props.push([p[1], p[2]]);
      }
      k = end < 0 ? lines.length : end;
      continue;
    }
    const dated = [...t.matchAll(/(SCHEDULED|DEADLINE):\s*<([^>]+)>/g)];
    if (dated.length && !t.replace(/(SCHEDULED|DEADLINE):\s*<[^>]+>/g, '').trim()) {
      for (const [, kind, value] of dated) {
        const d = orgDate(value);
        if (!d) continue;
        if (/[.+]\+?\d+[hdwmy]/.test(value)) info('repeat', `Repeating ${kind.toLowerCase()} dates (${value}) became a single date`, where);
        if (kind === 'SCHEDULED') c.scheduled = d;
        else c.deadline = d;
      }
      continue;
    }
    const p = PROP.exec(t);
    // properties may come before a block's text as well as after it (Logseq writes `- id:: …` first at times)
    if (p) {
      const key = p[1].toLowerCase();
      const v = (p[2] ?? '').trim();
      if (key === 'id' && UUID.test(v)) c.uuid = v;
      else if (key === 'collapsed') c.collapsed = v === 'true';
      else if (key === 'heading') c.heading = /^[1-6]$/.test(v) ? Number(v) : v === 'true' ? 2 : null;
      else if (key === 'logseq.order-list-type') c.numbered = v === 'number';
      else if (MARKERS[key.toUpperCase()]) {
        // older Logseq kept when a task's marker changed (`done:: 1621908710666`): the done time is closedAt
        if ((key === 'done' || key.startsWith('cancel')) && /^\d{12,13}$/.test(v)) c.closed = Number(v);
      } else if (!BLOCK_SETTINGS.has(key)) c.props.push([p[1], v]);
      continue;
    }
    c.lines.push(l);
  }
  while (c.lines.length && !c.lines[c.lines.length - 1].trim()) c.lines.pop();
  return c;
}

/** `2026-10-29 Thu 10:00 .+1w` → `2026-10-29T10:00` */
function orgDate(s: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:\s+[A-Za-z]{2,3})?(?:\s+(\d{1,2}:\d{2}))?/.exec(s.trim());
  if (!m) return null;
  return m[1] + (m[2] ? 'T' + m[2].padStart(5, '0') : '');
}

/** `2026-10-29 Thu 10:00:12` → ms, in the importing device's time zone (Logseq writes local times) */
function orgTime(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:\s+[A-Za-z]{2,3})?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s.trim());
  if (!m) return null;
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime();
  return Number.isFinite(t) ? t : null;
}

const stripRef = (s: string) => s.trim().replace(/^#?\[\[(.*)\]\]$/, '$1').replace(/^#/, '').trim();
const parentTitle = (t: string) => (t.includes('/') ? t.slice(0, t.lastIndexOf('/')) : '');

// ---------------------------------------------------------------- queries

/**
 * Logseq's simple queries → Sage's query language, for the parts both have: and/or/not, task
 * markers, priority A, [[page]] links, #tags and "text". Anything else returns null.
 */
export function translateQuery(src: string, ref: (title: string) => string): string | null {
  const toks = src.match(/"(?:[^"\\]|\\.)*"|\[\[[^\]]+\]\]|#\[\[[^\]]+\]\]|[()]|[^\s()]+/g) ?? [];
  let i = 0;
  const flags: Record<string, string> = { todo: '@todo', later: '@todo', doing: '@inprogress', now: '@inprogress', waiting: '@waiting', wait: '@waiting', done: '@done', canceled: '@canceled', cancelled: '@canceled' };
  const expr = (): string | null => {
    const t = toks[i++];
    if (t === undefined) return null;
    if (t === '(') {
      const op = (toks[i++] ?? '').toLowerCase();
      const args: string[] = [];
      while (i < toks.length && toks[i] !== ')') {
        if (op === 'task' || op === 'todo' || op === 'priority') {
          args.push(toks[i++]);
          continue;
        }
        const e = expr();
        if (e === null) return null;
        args.push(e);
      }
      if (toks[i++] !== ')') return null;
      switch (op) {
        case 'and':
        case 'or':
          return args.length === 1 ? args[0] : '(' + args.join(` ${op} `) + ')';
        case 'not':
          return args.length === 1 ? `not ${args[0]}` : `not (${args.join(' or ')})`;
        case 'task':
        case 'todo': {
          const fs = [...new Set(args.map((a) => flags[a.toLowerCase()]))];
          if (!fs.length || fs.some((f) => !f)) return null;
          return fs.length === 1 ? fs[0] : '(' + fs.join(' or ') + ')';
        }
        case 'priority':
          return args.length === 1 && args[0].toLowerCase() === 'a' ? '@important' : null;
        default:
          return null;
      }
    }
    if (t === ')') return null;
    if (t.startsWith('"')) return t;
    if (t.startsWith('[[')) return ref(t.slice(2, -2));
    if (t.startsWith('#[[')) return /^[\p{L}\p{N}_][\p{L}\p{N}_/-]*$/u.test(t.slice(3, -2)) ? '#' + t.slice(3, -2) : null;
    if (t.startsWith('#')) return t;
    return /^[\p{L}\p{N}]+$/u.test(t) ? `"${t}"` : null;
  };
  const parts: string[] = [];
  while (i < toks.length) {
    const e = expr();
    if (e === null) return null;
    parts.push(e);
  }
  if (!parts.length) return null;
  const q = parts.join(' ');
  return q.startsWith('(') && q.endsWith(')') && parts.length === 1 ? q.slice(1, -1) : q;
}

/** read + plan + apply in one go (CLI, tests) */
export async function importLogseq(ws: Workspace, input: Uint8Array | ExportEntry[], opts: ApplyOptions = {}): Promise<ImportReport> {
  return applyImport(ws, planLogseqImport(ws, await readLogseqGraph(input)), opts);
}

