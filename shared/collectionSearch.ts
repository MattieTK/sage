// Plain-text search inside a collection: what the "Search in <collection>" box above a view matches.
// A page is searched by what it says (`pageParts` in pagesearch.ts): its title, each property's value as
// displayed, and its own lines. This is not the query language (that's a view's Filter).
import type { Field } from './types';
import { formatDate } from './dates';
import { norm, type PagePart } from './pagesearch';

/** The words and "quoted phrases" of a search, normalized. A phrase still being typed (no closing quote) counts. */
export function textTerms(q: string): string[] {
  const out: string[] = [];
  for (const m of norm(q).matchAll(/["“”]([^"“”]*)["“”]?|([^\s"“”]+)/g)) {
    const t = (m[1] ?? m[2]).trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** every term is somewhere in the page, in any order; a phrase within one title, value or line */
export function matchesAll(parts: PagePart[], terms: string[]): boolean {
  return terms.every((t) => parts.some((p) => p.norm.includes(t)));
}

/** what a view shows of each page besides its title */
export interface Shown {
  fields: readonly Field[];
  /** how many of the page's first lines */
  lines: number;
}

/** a date as the views' chips word it: "Today", "Nov 12", "Jan 7, 2027 14:30" */
const chipDate = (v: unknown) => {
  const s = String(v);
  return formatDate(s.slice(0, 10), { weekday: false }) + (s.length > 10 ? ' ' + s.slice(11, 16) : '');
};

/** is the term readable in this part where the view shows it? A date is found by its year and by how it's stored
    too, which a chip saying "Nov 12" doesn't show. */
function onShow(p: PagePart, t: string, shown: Shown): boolean {
  if (p.kind === 'title') return p.norm.includes(t);
  if (p.kind === 'line') return p.index! < shown.lines && p.norm.includes(t);
  if (!shown.fields.some((f) => f.id === p.field!.id)) return false;
  return p.field!.type === 'datetime' ? p.values!.some((v) => norm(chipDate(v)).includes(t)) : norm(p.text).includes(t);
}

/** The parts to show beside a result so it explains itself: for each term that nothing on show contains
    (the title, the view's properties, its preview lines), the first part that does. */
export function unseenMatches(parts: PagePart[], terms: string[], shown: Shown): PagePart[] {
  const out: PagePart[] = [];
  for (const t of terms) {
    if (parts.some((p) => onShow(p, t, shown))) continue;
    const hit = parts.find((p) => p.norm.includes(t));
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

/** A part as one line of text, starting a word or two before its first match when that's further in, so the
    match shows even where the line is cut short (a card): "Customer: Halcyon Health", "…gallery for Larkspur; …". */
export function excerpt(part: PagePart, terms: string[], lead = 12): string {
  let text = part.text;
  // offsets in the normalized text are offsets in the text itself unless normalizing changed its length
  const shown = norm(text);
  const at = shown.length === text.length ? Math.min(...terms.map((t) => shown.indexOf(t)).filter((i) => i >= 0), text.length) : 0;
  if (at > lead * 2 && at < text.length) {
    // start at a word, a little before the match
    const from = text.lastIndexOf(' ', at - lead);
    text = '…' + text.slice(from < 0 ? at - lead : from + 1);
  }
  return part.kind === 'prop' ? `${part.field!.label}: ${text}` : text;
}
