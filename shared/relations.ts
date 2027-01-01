// What a page shows of the pages that link to it through a page-link property (see Workspace.relatedByProperty).
import type { Collection, Field, Page } from './types';

/** whether a property has something to show: an unticked checkbox, an empty list and '' don't */
export function hasValue(f: Field, v: unknown): boolean {
  if (v === undefined || v === null || v === '' || v === false) return false;
  if (Array.isArray(v)) return v.some((x) => hasValue(f, x));
  return true;
}

/** The properties a collection puts on its cards, most telling first: what its first board groups by (on the
    board that's the column a card is in) and then that board's card properties. A collection with no board
    gives its first table's first three columns. Formulas, images and files aren't summary material. */
export function cardFields(c: Collection): Field[] {
  const board = c.views.find((v) => v.type === 'board');
  const table = c.views.find((v) => v.type === 'table');
  const ids = board ? [board.groupFieldId, ...(board.fieldIds ?? [])] : table ? (table.fieldIds ?? c.fields.map((f) => f.id)).slice(0, 3) : [];
  const out: Field[] = [];
  for (const id of ids) {
    const f = c.fields.find((x) => x.id === id);
    if (f && !out.includes(f) && f.type !== 'formula' && f.type !== 'image' && f.type !== 'file') out.push(f);
  }
  return out;
}

/** The properties shown beside the pages of one relationship: the collection's card properties, without the
    property that forms the link (it's this page on every row) and without any that none of the pages has
    filled in, at most `max`. They're chosen over all the group's pages, so showing more rows adds no column. */
export function relationFields(c: Collection, linkFieldId: string, pages: Page[], max = 4): Field[] {
  return cardFields(c)
    .filter((f) => f.id !== linkFieldId && pages.some((p) => hasValue(f, p.props?.[f.id])))
    .slice(0, max);
}
