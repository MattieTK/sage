// What a link's preview card shows (src/ui/LinkPreview.tsx): which thing an element on screen points to, the
// first lines of a page or under a line, and which of a page's properties to show. Kept free of the DOM and
// the app so it can be tested.
import type { Block, Collection, Field, ID, Page } from './types';
import type { Store } from './store';
import { keyFields, resultFields } from './pagesearch';

/**
 * What an element links to, as written in its `data-preview` attribute: `page:<id>` (a property chip, a relation
 * row, a backlink group's title), `title:<title>` (a [[page link]], which may name a page that doesn't exist
 * yet), `tag:<name>` (a #tag, previewed only when it's a page), `ref:<block id>` and `date:<yyyy-mm-dd>`.
 */
export type PreviewTarget = { kind: 'page' | 'title' | 'tag' | 'ref' | 'date'; v: string };

const KINDS = new Set(['page', 'title', 'tag', 'ref', 'date']);

export function parsePreviewKey(key: string | null | undefined): PreviewTarget | null {
  if (!key) return null;
  const i = key.indexOf(':');
  if (i < 0) return null;
  const kind = key.slice(0, i);
  const v = key.slice(i + 1);
  if (!KINDS.has(kind) || !v) return null;
  return { kind: kind as PreviewTarget['kind'], v };
}

export interface PreviewLine {
  block: Block;
  /** the line as it reads (from `label`) */
  text: string;
  /** levels below where the preview started, at most 2 */
  depth: number;
}

/**
 * The first `max` lines under `parentId` (a page's top level when null) as they read, depth first in outline
 * order. `label` gives a line's text as a reader sees it, or null for a line that isn't text (a query, an
 * embed); empty lines and those are left out, and so are the lines a collapsed line hides. Stops as soon as
 * it has enough, so a page of thousands of lines costs no more than one of four.
 */
export function previewLines(store: Store, pageId: ID, parentId: ID | null, max: number, label: (b: Block) => string | null): PreviewLine[] {
  const out: PreviewLine[] = [];
  const seen = new Set<ID>();
  const walk = (parent: ID | null, depth: number) => {
    for (const b of store.childrenOf(pageId, parent)) {
      if (out.length >= max) return;
      if (seen.has(b.id)) continue; // cycle guard, as in Store.flatten
      seen.add(b.id);
      const text = b.type === 'divider' ? null : label(b);
      if (text && text.trim()) out.push({ block: b, text: text.trim(), depth: Math.min(depth, 2) });
      if (!b.collapsed) walk(b.id, depth + 1);
    }
  };
  walk(parentId, 0);
  return out;
}

/**
 * The properties a page's preview shows, at most `max`: the ones its collection puts on cards and in table
 * columns first (`keyFields`), then its other properties in the collection's order. Only those with a value,
 * and none that is a tick or a picture (`resultFields`). A formula always has a value, so it's shown only
 * where the collection chose to show it.
 */
export function previewFields(page: Page, c: Collection | undefined, max: number): Field[] {
  if (!c) return [];
  return resultFields(page, c, [...keyFields(c), ...c.fields.filter((f) => f.type !== 'formula')], [], max);
}
