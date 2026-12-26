// What a card's properties do when clicked, and how the card's "…" menu words them. Kept free of React and
// the app so it can be tested without a browser; CardProps.tsx draws with it.
import type { Field } from '../../../shared/types';

/** no value: nothing to show on a card, so no chip to click */
export const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

/**
 * What a click on a property's value does on a card:
 * - `edit`: opens the property's editor where the value is;
 * - `toggle`: a checkbox flips;
 * - `link`: the value is a link (a linked page, a URL, a file), and a link is always a link, so the click follows
 *   it. The property is still set from the card's "…" menu;
 * - `null`: nothing. Formulas are computed, and a page in a dynamic collection only has the properties of its
 *   own collection (`own`: that collection's fields, undefined when it's gone).
 */
export function cardPropClick(f: Field, own: Field[] | undefined): 'edit' | 'toggle' | 'link' | null {
  if (f.type === 'formula' || !own?.some((x) => x.id === f.id)) return null;
  if (f.type === 'checkbox') return 'toggle';
  if (f.type === 'record' || f.type === 'url' || f.type === 'file') return 'link';
  return 'edit';
}

/** the properties a card's "…" menu offers: every one of `fields` that can be set on this page, once each */
export function cardMenuFields(fields: Field[], own: Field[] | undefined): Field[] {
  return fields.filter((f, i) => cardPropClick(f, own) !== null && fields.findIndex((x) => x.id === f.id) === i);
}

const MAX_CHARS = 32;

/**
 * A property's value in a few words, for the menu row that sets it. `values` is the value as a person reads it,
 * one string each (`displayValues` in shared/pagesearch.ts); '' when there's nothing to read.
 */
export function menuValue(f: Field, values: string[]): string {
  const text = values.join(f.type === 'tag' ? ' ' : ', ');
  return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS - 1).trimEnd() + '…' : text;
}
