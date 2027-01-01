import { storageNamespace } from '../../../shared/identity';
// Single source of truth for how inline tokens look, shared by the static renderer (Inline.tsx)
// and the Lexical editor nodes, so a line never changes layout when it enters or leaves editing.
import { formatDate, todayIso } from '../../../shared/dates';
import { parseInline, plainText } from '../../../shared/inline';
import { textTable } from '../../../shared/rich';
import { app } from '../../client/app';

export function dateLabel(date: string, time?: string | null) {
  return formatDate(date, { weekday: true }) + (time ? ' ' + time : '');
}

/** today / past: colour hints; whether "past" means overdue is decided by the block (CSS: .task-open) */
export function dateClass(date: string) {
  const t = todayIso();
  return 'date-chip' + (date === t ? ' today' : date < t ? ' past' : '');
}

export function mentionLabel(handle: string) {
  const m = app.members().find((x) => x.handle.toLowerCase() === handle.toLowerCase());
  return m ? '@' + m.name : null;
}

/** a block's text as a reader sees it on one line: dates and people as their chips label them */
export function displayText(text: string, depth = 0): string {
  const ref = (rid: string) => {
    const t = app.store.block(rid)?.text;
    return t == null ? undefined : depth < 2 ? displayText(t, depth + 1) : t;
  };
  return plainText(parseInline(text), ref, { date: dateLabel, mention: mentionLabel }).replace(/\n/g, ' ');
}

/** a line's text as a breadcrumb shows it: as a reader sees it (displayText), cut to `max` characters */
export function crumbLabel(text: string, max = 30): string {
  const heads = textTable(text)?.head;
  // a table is called by its columns, not by its Markdown
  const t = heads ? 'Table: ' + (heads.map((h) => displayText(h).trim()).filter(Boolean).join(', ') || `${heads.length} columns`) : displayText(text).trim();
  if (!t) return '…';
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

/** what a ((block reference)) shows: the referenced block's visible text */
export function blockRefLabel(id: string) {
  const b = app.store.block(id);
  if (!b) return '((missing block))';
  return displayText(b.text ?? '').slice(0, 120) || '((empty block))';
}

/** the classes of a block's text element; used by both the static view and the editor */
export function contentClass(b: { type: string; level?: number | null; status?: string | null; lang?: string | null }): string {
  const c = ['content'];
  if (b.type === 'quote') c.push('quote');
  if (b.type === 'code') c.push('code-block');
  if (b.type === 'callout') c.push('callout', b.lang ?? 'note');
  if (b.type === 'task') {
    const s = b.status ?? 'todo';
    if (s === 'done') c.push('done');
    else if (s === 'canceled') c.push('canceled');
    else c.push('task-open');
  }
  return c.join(' ');
}

const WIDGET_MACROS = new Set(['query', 'embed', 'youtube', 'video', 'iframe']);

/** a block whose whole text is one block-level macro renders as a widget, not as a line of text */
export function widgetMacro(text: string | null | undefined): { name: string; arg: string } | null {
  const nodes = parseInline((text ?? '').trim());
  if (nodes.length !== 1 || nodes[0].t !== 'macro') return null;
  const m = nodes[0];
  return WIDGET_MACROS.has(m.name) || pluginMacro(m.name) ? { name: m.name, arg: m.arg } : null;
}

let pluginMacro: (name: string) => boolean = () => false;
export function setPluginMacroLookup(fn: (name: string) => boolean) {
  pluginMacro = fn;
}

/** rewrite the argument of a widget block's macro, keeping its name */
export function withMacroArg(name: string, arg: string) {
  return `{{${name}${arg.trim() ? ' ' + arg.trim() : ''}}}`;
}

/**
 * The line that holds a search as a live query, or null when the query can't be held in one. The macro ends
 * at the first `}}` (shared/inline.ts), so a query with `}}` in it, or ending in `}`, would end early and
 * leave the rest as text.
 */
export function liveQueryLine(q: string): string | null {
  const v = q.trim();
  return v && !v.includes('}}') && !v.endsWith('}') ? withMacroArg('query', v) : null;
}
export const LIVE_QUERY_UNSAFE = 'A live query can’t contain “}}” or end with “}”.';

/** what a search dragged onto a page carries: its query, which the drop turns into a live query line */
export const QUERY_DRAG_MIME = `application/x-${storageNamespace}-query`;

/** the row's type class: carries the type scale (see .row.t-* in styles.css) */
export function rowTypeClass(b: { type: string; level?: number | null }): string {
  return b.type === 'heading' ? `t-h${Math.min(6, Math.max(1, b.level ?? 1))}` : `t-${b.type}`;
}
