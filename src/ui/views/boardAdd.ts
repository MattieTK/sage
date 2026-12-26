// Adding a card from a board column: what the new page gets and where it goes. Nothing here touches the
// browser, so it can be tested with a plain Workspace.
import type { Field, FieldType, Page, View } from '../../../shared/types';
import type { Workspace } from '../../../shared/workspace';

/** the end of the column a card is added at: the header's "+" adds at the top, the row that ends the column at the bottom */
export type AddAt = 'top' | 'bottom';

/** The value a page needs to sit in a column: the column's own, true or false for a checkbox, none for "No …". */
export function columnValue(type: FieldType, columnId: string): string | boolean | null {
  if (type === 'checkbox') return columnId === 'true';
  return columnId || null;
}

/**
 * A view's custom order with a new page at the start or the end of one column.
 *
 * `column` is that column's cards in the order the view shows them. Pages the order doesn't list sort after
 * the ones it does, so a column shows its listed cards first. That decides both ends: the new page goes
 * before the column's first card when the order lists it, and anywhere in the order when it doesn't; to end
 * the column, the cards the order doesn't list are listed first, as shown, so the new page can follow them.
 * Pages of other columns keep their places.
 */
export function placeInOrder(order: string[] | undefined, column: string[], id: string, at: AddAt): string[] {
  const next = (order ?? []).filter((x) => x !== id);
  const listed = new Set(next);
  const cards = column.filter((x) => x !== id);
  if (at === 'top') {
    const first = cards[0];
    next.splice(first !== undefined && listed.has(first) ? next.indexOf(first) : next.length, 0, id);
    return next;
  }
  for (const x of cards) if (!listed.has(x)) next.push(x);
  const last = cards[cards.length - 1];
  next.splice(last === undefined ? next.length : next.indexOf(last) + 1, 0, id);
  return next;
}

/**
 * Make the page for a new card, as one step to undo. It gets the column's value for the property the board
 * groups by and whatever the collection's template gives, except that the template never moves it to another
 * column: a card added under "No status" has no status. When the view is in custom order the page goes to
 * that end of the column; any other sort places it itself, and the view's sort is left alone.
 */
export function addCard(ws: Workspace, o: { collectionId: string; view: View; field: Field; columnId: string; column: string[]; title: string; at: AddAt }): Page {
  // not labelled: a labelled step merges with the one before it, and each card is its own step to undo
  return ws.transact(() => {
    const value = columnValue(o.field.type, o.columnId);
    const p = ws.createPage({ collectionId: o.collectionId, title: o.title, props: value === null ? {} : { [o.field.id]: value } });
    if (value === null && p.props?.[o.field.id] != null) ws.setProp(p.id, o.field.id, null);
    if (o.view.sortFieldId === 'custom') ws.updateView(o.collectionId, o.view.id, { customOrder: placeInOrder(o.view.customOrder, o.column, p.id, o.at) });
    return ws.store.page(p.id) ?? p;
  });
}

/**
 * A column's cards with the ones just added kept beside the composer they were typed in: newest first under
 * a composer at the top, in the order typed above one at the bottom. A sort or a filter that would put a new
 * card somewhere else (or hide it) gets its way when the composer closes; until then what was just typed
 * stays where it was typed.
 */
export function besideComposer<T extends { id: string }>(cards: T[], added: T[], at: AddAt): T[] {
  if (!added.length) return cards;
  const held = new Set(added.map((p) => p.id));
  const rest = cards.filter((p) => !held.has(p.id));
  return at === 'top' ? [...[...added].reverse(), ...rest] : [...rest, ...added];
}
