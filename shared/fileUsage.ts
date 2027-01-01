/**
 * Where a workspace's uploaded files are used: the one pass the Files page reads for "Used in N" and Unused,
 * and the server reads before it deletes anything.
 *
 * An upload lives at `/files/<workspace>/<id>/<name>`. The id is unique, so a file is known by it alone,
 * whatever the name looks like where it's written (`%20` or a space, an absolute address or not).
 */
import type { Block, Collection, Page } from './types';

/** a link to an uploaded file, read from its address */
export interface FileRef {
  ws: string;
  /** the id the upload was stored under: the first part of its key */
  id: string;
  /** `<id>/<name>`, as the server stores it */
  key: string;
  /** the file's name, decoded */
  name: string;
}

// `/files/<workspace>/<id>/<name…>`, anywhere in a value (absolute or not); the name runs to the end, `?` or `#`
const FILE_RE = /\/files\/([\w-]+)\/([\w-]+)\/([^?#]+)/;
// the same inside text, where the name ends at whatever closes the link
const IN_TEXT_RE = /\/files\/([\w-]+)\/([\w-]+)\//g;

/** what a value names when it's a link to an uploaded file */
export function fileRef(url: string | null | undefined): FileRef | null {
  if (!url || url.startsWith('data:')) return null;
  const m = FILE_RE.exec(url);
  if (!m) return null;
  let name = m[3];
  try {
    name = decodeURIComponent(name);
  } catch {
    /* a stray % in the name: keep it as written */
  }
  return { ws: m[1], id: m[2], key: `${m[2]}/${name}`, name };
}

/** the name of an uploaded file from its address ('' when it isn't one): what search reads for an image or file line */
export function fileName(url: string | null | undefined): string {
  return fileRef(url)?.name ?? '';
}

/** one place a file is used */
export interface FileUse {
  /** the page it's on (for a collection's banner or template, none) */
  pageId?: string;
  /** the line it's on, or whose text links to it */
  blockId?: string;
  collectionId?: string;
  where: 'line' | 'text' | 'banner' | 'property' | 'collection';
  /** the property it's the value of */
  fieldId?: string;
  /** the page or collection is in the trash: restoring it would show the file again, so it still counts */
  trashed: boolean;
}

/** what the pass reads: a Store, or anything with the same maps */
export interface UsageSource {
  pages: Map<string, Page>;
  blocks: Map<string, Block>;
  collections: Map<string, Collection>;
}

/**
 * File id → the places it's used, for this workspace's uploads. It reads lines (an image or file line's
 * address, and links in text), page banners, file and image property values (any property holding an upload's
 * address, in fact, and a line's own `key:: value` properties), and collections' banners and templates.
 * Deleted lines don't count; pages and collections in the trash do, marked `trashed`.
 */
export function fileUsage(src: UsageSource, wsId: string): Map<string, FileUse[]> {
  const uses = new Map<string, FileUse[]>();
  const add = (url: unknown, use: FileUse) => {
    if (typeof url !== 'string') return;
    const r = fileRef(url);
    if (!r || r.ws !== wsId) return;
    const list = uses.get(r.id);
    if (list) list.push(use);
    else uses.set(r.id, [use]);
  };
  /** a property value: one address, a list of them, or something else entirely */
  const addValue = (v: unknown, use: FileUse) => {
    if (Array.isArray(v)) for (const x of v) add(x, use);
    else add(v, use);
  };
  /** text that may hold several addresses (links, bare addresses, markdown): each file once per place */
  const addText = (text: string, use: FileUse) => {
    if (!text.includes('/files/')) return;
    const seen = new Set<string>();
    for (const m of text.matchAll(IN_TEXT_RE)) {
      if (m[1] !== wsId || seen.has(m[2])) continue;
      seen.add(m[2]);
      const list = uses.get(m[2]);
      if (list) list.push(use);
      else uses.set(m[2], [use]);
    }
  };

  const collections = src.collections;
  const trashedPage = (p: Page) => !!p.deleted || !!collections.get(p.collectionId)?.deleted;
  for (const p of src.pages.values()) {
    const trashed = trashedPage(p);
    if (p.banner) add(p.banner, { pageId: p.id, where: 'banner', trashed });
    for (const [fieldId, v] of Object.entries(p.props ?? {})) addValue(v, { pageId: p.id, where: 'property', fieldId, trashed });
  }
  for (const b of src.blocks.values()) {
    if (b.deleted) continue;
    const p = src.pages.get(b.pageId);
    if (!p) continue;
    const trashed = trashedPage(p);
    if (b.url) add(b.url, { pageId: p.id, blockId: b.id, where: 'line', trashed });
    if (b.text) addText(b.text, { pageId: p.id, blockId: b.id, where: 'text', trashed });
    for (const v of Object.values(b.props ?? {})) addValue(v, { pageId: p.id, blockId: b.id, where: 'property', trashed });
  }
  for (const c of collections.values()) {
    const trashed = !!c.deleted;
    if (c.banner) add(c.banner, { collectionId: c.id, where: 'collection', trashed });
    for (const v of Object.values(c.template?.props ?? {})) addValue(v, { collectionId: c.id, where: 'collection', trashed });
    if (c.template?.markdown) addText(c.template.markdown, { collectionId: c.id, where: 'collection', trashed });
  }
  return uses;
}
