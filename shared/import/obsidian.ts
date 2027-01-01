// Obsidian → Sage import. Pure and isomorphic, like the Thymer importer.
//
// Input is a vault: its folder, or a ZIP of it.
//
//   <Vault>/.obsidian/daily-notes.json       { folder, format }: where daily notes live, and their name (Moment tokens)
//   <Vault>/.obsidian/plugins/periodic-notes/data.json   the same, when the Periodic Notes plugin manages them
//   <Vault>/<Folder>/…/<Note>.md             notes: optional YAML frontmatter, then Markdown
//   <Vault>/…/<file>                         attachments, anywhere (linked by name or by path)
//   *.canvas, *.excalidraw.md                canvases and drawings (not imported)
//
// How it maps:
//   - each top-level folder is a collection, and notes at the top of the vault go into one named
//     after the vault; deeper folders become pages that hold their notes (a folder note — a note
//     named like its folder — is that page);
//   - daily notes become journal days, and links to them (`[[2026-10-29]]`) become dates;
//   - frontmatter becomes properties of the note's collection (types inferred from the values),
//     `tags` a tag property, `aliases` the other names links may use;
//   - the body becomes an outline (document.ts): headings own their sections;
//   - `[[Note]]`, `[[Note|label]]`, `[[Note#^block]]`, `![[Note]]`, `![[image.png]]`, `[label](Note.md)`,
//     `#tags`, `==highlights==`, `- [ ]` tasks (with the Tasks plugin's `[/]` and `[-]`),
//     `> [!note]` callouts and `^block` ids all come across.
//
// Ids are obsc_/obsp_/obsb_ + a hash of the vault and the note's path (blocks: their ^id, or their
// position), so re-importing the vault updates what was imported.
import type { ID, TaskStatus } from '../types';
import { flagByMarker } from '../types';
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
  summarize,
  type ApplyOptions,
  type ExportEntry,
  type ImportPlan,
  type ImportReport,
  type PlanBlock,
  type PlanCollection,
  type PlanPage,
} from './common';
import { parseDocument, type DocNode } from './document';
import { Attachments, caption, docToBlocks, join, looksLikeImage, notesViews, planFields, plural, reporter, type PropPage } from './notes';

export interface ObsidianNote {
  /** path inside the vault, e.g. "Projects/Website.md" */
  path: string;
  dir: string;
  /** file name without .md: the note's title */
  base: string;
  front: [string, string | string[]][];
  lines: string[];
  /** where the body starts */
  start: number;
  modified?: number;
}

export interface ObsidianVault {
  name: string;
  notes: ObsidianNote[];
  files: Map<string, Uint8Array>;
  daily: { folder: string; format: string } | null;
  skipped: { canvas: number; drawings: number; other: string[] };
}

const NOT_ZIP = 'This is not a ZIP file. Choose a ZIP of your Obsidian vault, or the vault’s folder.';

export async function readObsidianVault(input: Uint8Array | ExportEntry[]): Promise<ObsidianVault> {
  return parseObsidianVault(await readEntries(input, NOT_ZIP));
}

export function parseObsidianVault(entries: ExportEntry[]): ObsidianVault {
  const clean = cleanEntries(entries, (p) => /(^|\/)\.obsidian\/(?:daily-notes\.json|plugins\/periodic-notes\/data\.json)$/.test(p));
  // the vault is the folder holding .obsidian/, or else the folder every file is in
  const config = clean.find((e) => /(^|\/)\.obsidian\//.test(e.path));
  let root = config ? config.path.slice(0, config.path.indexOf('.obsidian/')).replace(/\/$/, '') : commonDir(clean.map((e) => e.path));
  const prefix = root ? root + '/' : '';
  const rel = (p: string) => (p.startsWith(prefix) ? p.slice(prefix.length) : null);

  let daily: ObsidianVault['daily'] = null;
  const notes: ObsidianNote[] = [];
  const files = new Map<string, Uint8Array>();
  const skipped: ObsidianVault['skipped'] = { canvas: 0, drawings: 0, other: [] };
  for (const e of clean) {
    const r = rel(e.path);
    if (r === null) continue;
    if (r.startsWith('.obsidian/')) {
      try {
        const cfg = JSON.parse(asText(e.data)) as { folder?: string; format?: string; daily?: { folder?: string; format?: string; enabled?: boolean } };
        const d = r.endsWith('daily-notes.json') ? cfg : cfg.daily?.enabled === false ? undefined : cfg.daily;
        // the Periodic Notes plugin replaces the core setting when it's on
        if (d && (!daily || r.includes('periodic-notes'))) daily = { folder: (d.folder ?? '').replace(/^\/|\/$/g, ''), format: d.format || 'YYYY-MM-DD' };
      } catch {
        /* a config we can't read: fall back to the defaults */
      }
      continue;
    }
    if (/\.canvas$/i.test(r)) {
      skipped.canvas++;
      continue;
    }
    if (/\.md$/i.test(r)) {
      const lines = asText(e.data).split('\n');
      const { entries: front, end } = parseFrontmatter(lines);
      if (/\.excalidraw\.md$/i.test(r) || front.some(([k]) => k === 'excalidraw-plugin')) {
        skipped.drawings++;
        continue;
      }
      notes.push({ path: r, dir: parentDir(r), base: baseName(r).replace(/\.md$/i, ''), front, lines, start: end, modified: e.modified });
      continue;
    }
    files.set(r, asBytes(e.data));
  }
  if (!root) root = 'Obsidian';
  return { name: baseName(root) || 'Obsidian', notes, files, daily, skipped };
}

function commonDir(paths: string[]): string {
  if (!paths.length) return '';
  let dir = parentDir(paths[0]);
  for (const p of paths) while (dir && !p.startsWith(dir + '/')) dir = parentDir(dir);
  return dir;
}

const PAGE = 'obsp_';
const BLOCK = 'obsb_';
const COLL = 'obsc_';
/** properties that are Obsidian's own settings for a note, not data */
const SKIP_PROPS = new Set(['cssclasses', 'cssclass', 'publish', 'permalink', 'position']);

export function planObsidianImport(ws: Workspace, vault: ObsidianVault): ImportPlan {
  const { issues, warn, info } = reporter();
  const files = new Attachments(vault.files);
  const vkey = vault.name.toLowerCase();
  const pid = (key: string) => PAGE + 'h' + hash(vkey + '|' + key.toLowerCase());

  if (!vault.notes.length) warn('parse', 'No notes found. Choose your Obsidian vault’s folder, or a ZIP of it.');
  if (vault.skipped.canvas) info('not-imported', `${plural(vault.skipped.canvas, 'canvas wasn’t', 'canvases weren’t')} imported (Sage has no canvases)`);
  if (vault.skipped.drawings) info('not-imported', `${plural(vault.skipped.drawings, 'Excalidraw drawing wasn’t', 'Excalidraw drawings weren’t')} imported`);

  // ---- daily notes: the configured folder and format, or notes named like 2026-10-29
  const readDate = dateReader(baseName(vault.daily?.format || 'YYYY-MM-DD'), 'moment');
  const dailyFolder = vault.daily?.folder ?? null;
  const journalDate = (n: ObsidianNote): string | null => {
    if (dailyFolder !== null && dailyFolder !== '' && n.dir !== dailyFolder && !n.dir.startsWith(dailyFolder + '/')) return null;
    return readDate(n.base);
  };

  // ---- collections: one per top-level folder, one for the top of the vault
  const collections = new Map<string, PlanCollection>(); // top-level folder ('' for the root) → collection
  const collFor = (top: string): PlanCollection => {
    let c = collections.get(top);
    if (!c) {
      const name = top || vault.name;
      c = { id: COLL + 'h' + hash(vkey + '|' + top.toLowerCase()), journal: false, name, icon: 'ti-folder', description: null, itemName: null, fields: [], views: notesViews('obs_'), related: null, sidebar: { display: 'subpages', sortFieldId: 'title', sortDir: 'asc' }, source: top || '/' };
      collections.set(top, c);
      if (!ws.store.collections.get(c.id) && ws.store.liveCollections().some((x) => x.name.toLowerCase() === name.toLowerCase()))
        info('collection-name', `A collection called “${name}” already exists; the Obsidian one is imported next to it`, name);
    }
    return c;
  };
  const journal: PlanCollection = { id: ws.store.journalCollection()?.id ?? 'journal', journal: true, name: 'Journal', icon: 'ti-calendar-event', description: null, itemName: null, fields: [], views: [], related: null, sidebar: null, source: dailyFolder ?? '' };

  // ---- pages
  interface Meta extends PropPage {
    note: ObsidianNote | null;
    id: ID;
    key: string;
    title: string;
    coll: PlanCollection;
    journalDate: string | null;
    /** the folder this page stands for (a folder page, or a folder note) */
    folder?: string;
    parent?: string;
    aliases: string[];
  }
  const metas: Meta[] = [];
  const byPath = new Map<string, Meta>(); // lower-case path without .md → page
  const byName = new Map<string, Meta[]>(); // lower-case title → pages
  const folderPage = new Map<string, Meta>(); // folder → the page that holds its notes
  for (const n of vault.notes) {
    const date = journalDate(n);
    const top = n.dir.split('/')[0];
    const coll = date ? journal : collFor(n.dir ? top : '');
    const props = new Map<string, string[]>();
    const aliases: string[] = [];
    for (const [k, v] of n.front) {
      const vals = (Array.isArray(v) ? v : [v]).map(String).filter((x) => x.trim() !== '');
      const lk = k.toLowerCase();
      if (SKIP_PROPS.has(lk)) continue;
      if (lk === 'aliases' || lk === 'alias') {
        aliases.push(...vals.flatMap((x) => x.split(/,\s*/)));
        continue;
      }
      if (!vals.length) continue;
      // tags may be written "a, b" or "#a #b" as well as as a list
      props.set(k, lk === 'tags' || lk === 'tag' ? vals.flatMap((x) => x.split(/[,\s]+/)).map((x) => x.replace(/^#/, '')).filter(Boolean) : vals);
    }
    const m: Meta = { note: n, id: date ? 'journal:' + date : pid(n.path), key: n.path, title: date ?? n.base, coll, journalDate: date, props, aliases };
    metas.push(m);
    byPath.set(n.path.replace(/\.md$/i, '').toLowerCase(), m);
    byName.set(n.base.toLowerCase(), [...(byName.get(n.base.toLowerCase()) ?? []), m]);
  }
  // folders below the top level hold their notes as sub-pages: the folder note, or a page for the folder
  const folders = new Set<string>();
  for (const m of metas) if (m.note && !m.journalDate) for (let d = m.note.dir; d.includes('/'); d = parentDir(d)) folders.add(d);
  for (const d of [...folders].sort()) {
    const name = baseName(d);
    const note = byPath.get((d + '/' + name).toLowerCase()) ?? byPath.get(d.toLowerCase());
    if (note && !note.journalDate && note.coll === collFor(d.split('/')[0])) {
      note.folder = d;
      folderPage.set(d, note);
      continue;
    }
    const m: Meta = { note: null, id: pid('dir:' + d), key: 'dir:' + d, title: name, coll: collFor(d.split('/')[0]), journalDate: null, folder: d, props: new Map(), aliases: [] };
    metas.push(m);
    folderPage.set(d, m);
    byName.set(name.toLowerCase(), [...(byName.get(name.toLowerCase()) ?? []), m]);
  }
  const madeFolders = [...folderPage.values()].filter((m) => !m.note).length;
  if (madeFolders) info('folder', `${plural(madeFolders, 'folder', 'folders')} inside collections became pages that hold their notes`);
  // a page's parent is the page of the folder it's in (top-level folders are collections, not pages)
  for (const m of metas) {
    if (m.journalDate) continue;
    const dir = m.folder ? parentDir(m.folder) : m.note!.dir;
    const parent = dir.includes('/') ? folderPage.get(dir) : undefined;
    if (parent && parent !== m) m.parent = parent.id;
  }

  // titles must be unique in Sage: the shortest paths keep theirs
  const pages = metas.filter((m) => !m.journalDate).sort((a, b) => a.key.split('/').length - b.key.split('/').length || a.key.localeCompare(b.key));
  const claims = pages.map((m) => ({ title: m.title, collectionName: m.coll.name, where: m.note?.path ?? m.key.slice(4) }));
  claimTitles(ws, claims, new Set(metas.map((m) => m.id)), info);
  pages.forEach((m, i) => (m.title = claims[i].title));
  const byAlias = new Map<string, Meta>();
  for (const m of metas) for (const a of m.aliases) if (!byName.has(a.toLowerCase())) byAlias.set(a.toLowerCase(), m);
  const aliasCount = metas.reduce((n, m) => n + m.aliases.length, 0);
  if (aliasCount) info('alias', `${plural(aliasCount, 'alias', 'aliases')}: links that use one now name the page, with the alias as their label`);

  /** the note a link names: by path, or by name (nearest folder first, then the shortest path) */
  const resolve = (target: string, fromDir: string): Meta | undefined => {
    const t = safeDecode(target).replace(/\.md$/i, '').trim();
    if (!t) return undefined;
    if (t.includes('/')) return byPath.get(join(fromDir, t).toLowerCase()) ?? byPath.get(join('', t).toLowerCase());
    const hits = byName.get(t.toLowerCase());
    if (hits?.length) return hits.find((h) => h.note?.dir === fromDir) ?? [...hits].sort((a, b) => a.key.length - b.key.length)[0];
    return byAlias.get(t.toLowerCase());
  };

  // ---- block ids: a ^anchor names its block for good; others are numbered within the page
  /** the ids of blocks that have a ^anchor, so links to an anchor a note doesn't have fall back to the page */
  const anchors = new Set<ID>();
  const anchorId = (m: Meta, anchor: string) => BLOCK + 'h' + hash(vkey + '|' + m.key.toLowerCase() + '#^' + anchor);
  const headingIds = new Map<string, ID>(); // page id + lower-case heading → block id

  // ---- text
  let links = 0;
  const pageLink = (m: Meta, label?: string) => {
    links++;
    if (m.journalDate) return '@' + m.journalDate;
    return label && label.toLowerCase() !== m.title.toLowerCase() ? `[[${m.title}|${label}]]` : `[[${m.title}]]`;
  };
  const INLINE = /(!?)\[\[((?:[^\]\n\\]|\\.)+?)\]\]|(!?)\[((?:[^\]\\\n]|\\.)*)\]\((<[^>\n]+>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g;
  const convert = (src: string, m: Meta, where: string): string => {
    // code spans are verbatim
    return src
      .split(/(`[^`\n]*`)/)
      .map((part, i) => (i % 2 ? part : plain(part, m, where)))
      .join('');
  };
  const plain = (src: string, m: Meta, where: string): string => {
    let out = '';
    let last = 0;
    for (const x of src.matchAll(INLINE)) {
      out += escapePlain(src.slice(last, x.index), out);
      last = x.index! + x[0].length;
      const t = x[2] !== undefined ? wikilink(x[1] === '!', x[2], m, where) : mdlink(x[3] === '!', x[4], x[5], m, where);
      out += t.startsWith('@') ? chipSeparator(out) + t : t;
    }
    return out + escapePlain(src.slice(last), out);
  };
  const wikilink = (embed: boolean, inner: string, m: Meta, where: string): string => {
    const [target, ...rest] = inner.replace(/\\\|/g, '|').split('|');
    const label = rest.join('|').trim() || undefined;
    const [name, frag] = splitFrag(target.trim());
    const fromDir = m.note?.dir ?? '';
    // an attachment, linked by name
    if (name && /\.[a-z0-9]{1,5}$/i.test(name) && !/\.md$/i.test(name)) {
      const f = files.find(name, fromDir, true);
      if (!f) {
        warn('file-missing', `Attachment “${name}” isn’t in the vault`, where);
        return label ?? name;
      }
      return `[${label && !/^\d+(x\d+)?$/.test(label) ? label : baseName(f)}](${files.url(f)})`;
    }
    const target_ = name ? resolve(name, fromDir) : m;
    if (!target_) return embed ? `{{embed [[${name}]]}}` : label ? `[[${name}|${label}]]` : `[[${name}]]`;
    if (frag?.startsWith('^') && !anchors.has(anchorId(target_, frag.slice(1)))) warn('ref-missing', `“${name || m.title}” has no block ^${frag.slice(1)}; the link goes to the page`, where);
    else if (frag?.startsWith('^')) {
      links++;
      const ref = `((${anchorId(target_, frag.slice(1))}))`;
      if (label) info('link-label', 'Block references show the line they point to, so their labels were left out', where);
      return embed ? `{{embed ${ref}}}` : ref;
    }
    if (frag) {
      const h = headingIds.get(target_.id + '|' + frag.toLowerCase());
      if (h && !label && !embed) {
        links++;
        return `((${h}))`;
      }
      info('heading-link', 'Links and embeds of a heading now go to its page', where);
    }
    if (embed) return `{{embed ${pageLink(target_)}}}`;
    // an alias, or a title Sage had to change, stays as written
    return pageLink(target_, label ?? (name || undefined));
  };
  const mdlink = (image: boolean, label: string, rawTarget: string, m: Meta, where: string): string => {
    const target = rawTarget.replace(/^<|>$/g, '');
    // an image inside text is a link: Sage shows images as blocks of their own
    if (/^[a-z][\w+.-]*:/i.test(target)) return `[${label || (image ? 'image' : target)}](${target})`;
    const [path, frag] = splitFrag(safeDecode(target));
    if (/\.md$/i.test(path) || (!/\.[a-z0-9]{1,5}$/i.test(path) && path)) {
      const p = resolve(path, m.note?.dir ?? '');
      if (p) return frag?.startsWith('^') && anchors.has(anchorId(p, frag.slice(1))) ? `((${anchorId(p, frag.slice(1))}))` : image ? `{{embed ${pageLink(p)}}}` : pageLink(p, label);
    }
    if (!path) return label;
    const f = files.find(path, m.note?.dir ?? '', true);
    if (f) return `[${label || baseName(f)}](${files.url(f)})`;
    warn('link-missing', `A link to “${label || path}” points to something that isn’t in the vault`, where);
    return label || path;
  };
  /** a block that is only an image or attachment */
  const embedBlock = (src: string, m: Meta, where: string) => {
    const w = /^!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]$/.exec(src);
    const md = /^!\[([^\]]*)\]\((<[^>]+>|[^()\s]+)\)$/.exec(src);
    const target = w ? w[1].trim() : md ? md[2].replace(/^<|>$/g, '') : null;
    if (!target || /\.md$/i.test(target) || (w && !/\.[a-z0-9]{1,5}$/i.test(target))) return null;
    if (/^https?:/i.test(target)) return looksLikeImage(target) || md ? { type: 'image' as const, text: caption(md?.[1]), url: target } : null;
    const f = files.find(target, m.note?.dir ?? '', true);
    if (!f) {
      warn('file-missing', `Attachment “${target}” isn’t in the vault`, where);
      return { type: 'text' as const, text: `(missing file: ${baseName(target)})` };
    }
    const alt = caption(md?.[1] ?? (w?.[2] && !/^\d+(x\d+)?$/.test(w[2]) ? w[2] : ''));
    return { type: looksLikeImage(f) ? ('image' as const) : ('file' as const), text: alt || (looksLikeImage(f) ? '' : baseName(f)), url: files.url(f) };
  };

  /** the Tasks plugin writes dates and priorities as emoji after the text */
  const task = (src: string, st: TaskStatus, m: Meta, where: string): Partial<PlanBlock> => {
    const out: Partial<PlanBlock> = { status: st };
    let due: string | null = null;
    let text = src.replace(/\s*(📅|⏳|✅|🛫|➕|❌)\uFE0F?\s*(\d{4}-\d{2}-\d{2})/gu, (_x, e: string, d: string) => {
      if (e === '📅') due = d;
      else if (e === '⏳') out.scheduled = [d];
      else if ((e === '✅' && st === 'done') || (e === '❌' && st === 'canceled')) out.closedAt = new Date(d + 'T12:00').getTime();
      return '';
    });
    text = text.replace(/\s*🔁\uFE0F?\s*([^📅⏳✅🛫➕❌⏫🔺🔼🔽⏬]*)/gu, (_x, rule: string) => (info('repeat', `Repeating tasks (🔁 ${rule.trim()}) became single tasks`, where), ''));
    text = text.replace(/\s*(⏫|🔺|🔼|🔽|⏬)\uFE0F?/gu, (_x, p: string) => {
      if ((p === '⏫' || p === '🔺') && st === 'todo') out.status = 'important';
      else info('priority', 'Task priorities other than high were left out', where);
      return '';
    });
    out.text = convert(text.trim(), m, where) + (due ? ' @' + due : '');
    return out;
  };
  const status = (marker: string, where: string): TaskStatus => {
    const s = OBSIDIAN_TASKS[marker] ?? flagByMarker(marker)?.status;
    if (!s) info('value', `Tasks marked [${marker}] became to-dos`, where);
    return s ?? 'todo';
  };

  // ---- bodies (parsed first, so links to headings can find them)
  const docs = new Map<Meta, DocNode[]>();
  for (const m of metas) {
    if (!m.note) continue;
    const n = m.note;
    const where = (line: number) => `${n.path}:${line}`;
    let nodes = parseDocument(n.lines, n.start, { obsidian: true, note: (_c, line) => info('comment', 'Comments (%% … %%) were left out', where(line)) });
    // a note that starts with its own title as a heading: the page title already says it
    const first = nodes[0];
    if (first?.kind === 'heading' && first.level === 1 && first.text.trim().toLowerCase() === n.base.toLowerCase()) nodes = [...first.children, ...nodes.slice(1)];
    docs.set(m, nodes);
  }
  const blockIds = new Map<DocNode, ID>();
  for (const [m, nodes] of docs) {
    let seq = 0;
    const walk = (ns: DocNode[]) => {
      for (const d of ns) {
        seq++;
        const id = d.anchor ? anchorId(m, d.anchor) : BLOCK + 'h' + hash(vkey + '|' + m.key.toLowerCase() + '|' + seq);
        blockIds.set(d, id);
        if (d.anchor) anchors.add(id);
        if (d.kind === 'heading') {
          const k = m.id + '|' + d.text.trim().toLowerCase();
          if (!headingIds.has(k)) headingIds.set(k, id);
        }
        walk(d.children);
      }
    };
    walk(nodes);
  }

  // ---- properties: fields per collection, inferred from every page's values
  const propsOf = new Map<PropPage, Record<string, unknown>>();
  const titleId = (t: string) => {
    const m = resolve(t, '');
    return m && !m.journalDate ? m.id : undefined;
  };
  for (const c of collections.values()) {
    const ps = metas.filter((m) => m.coll === c);
    for (const [p, v] of planFields(c, ps, { prefix: 'obs_', page: titleId, date: (s) => readDate(s), tags: (k) => k === 'tags' || k === 'tag' })) propsOf.set(p, v);
  }
  for (const m of metas.filter((x) => x.journalDate && x.props.size)) info('carried-over', `Properties of the daily note ${m.journalDate} were kept on the day as carried-over properties`, m.note?.path);

  // ---- assemble
  const out: PlanPage[] = [];
  const principal = ws.principal;
  for (const m of metas) {
    const n = m.note;
    const where = (line: number) => `${n?.path ?? m.key}:${line}`;
    const blocks = n
      ? docToBlocks(docs.get(m)!, {
          id: (d) => blockIds.get(d)!,
          text: (s, line) => convert(s, m, where(line)),
          embed: (s, line) => embedBlock(s, m, where(line)),
          status: (marker, line) => status(marker, where(line)),
          task: (text, st, line) => task(text, st, m, where(line)),
          where,
          info,
        })
      : [];
    const props = m.journalDate ? Object.fromEntries([...m.props].map(([k, v]) => [k, v.length === 1 ? v[0] : v])) : (propsOf.get(m) ?? {});
    out.push({
      // journal days are written to the day's page (Workspace.journal), whatever id they're planned with
      id: m.journalDate ? 'j' + m.journalDate.replace(/-/g, '') + '_' + principal.replace(/[^A-Za-z0-9]/g, '').slice(0, 24) : m.id,
      key: m.key,
      path: n?.path ?? m.key,
      collectionId: m.coll.id,
      title: m.title,
      icon: m.note ? null : 'ti-folder',
      banner: null,
      parentId: m.parent ?? null,
      props,
      journalDate: m.journalDate,
      journalUser: m.journalDate ? principal : null,
      createdAt: n?.modified,
      updatedAt: n?.modified,
      blocks,
    });
  }
  // in the sidebar as in Obsidian's file explorer: the vault's own notes, then its folders by name
  const colls = [...collections.entries()].sort(([a], [b]) => Number(!!a) - Number(!!b) || a.localeCompare(b)).map(([, c]) => c);
  if (metas.some((m) => m.journalDate)) colls.push(journal);
  return {
    source: 'obsidian',
    blockPrefix: BLOCK,
    workspace: vault.name,
    collections: colls,
    pages: out,
    files: files.used,
    issues,
    summary: summarize(colls, out, links, files.used.size),
  };
}

/** the Tasks plugin's and themes' markers that differ from Sage's */
const OBSIDIAN_TASKS: Record<string, TaskStatus> = {
  ' ': 'todo',
  x: 'done',
  X: 'done',
  '/': 'inprogress',
  '-': 'canceled',
  '!': 'important',
  '?': 'discuss',
  '*': 'starred',
  '>': 'inprogress',
  '<': 'todo',
};

function splitFrag(t: string): [string, string | undefined] {
  const i = t.indexOf('#');
  return i < 0 ? [t, undefined] : [t.slice(0, i), t.slice(i + 1).trim() || undefined];
}

/** read + plan + apply in one go (CLI, tests) */
export async function importObsidian(ws: Workspace, input: Uint8Array | ExportEntry[], opts: ApplyOptions = {}): Promise<ImportReport> {
  return applyImport(ws, planObsidianImport(ws, await readObsidianVault(input)), opts);
}
