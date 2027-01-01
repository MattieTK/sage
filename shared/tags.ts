// Tags as the parser sees them: where each one sits in a line's text, what a tag may be called, and how
// renaming or removing one rewrites text. Only real tags change: `#web` in inline code, in an address
// (`example.com/#web`) or at the start of a longer tag (`#website`) isn't a tag, so it's left alone.
// Tags compare case-insensitively, as the store's index keeps them, and `a/b` is nested under `a`.
import { parseInline, tagMarkdown, type Inline } from './inline';

/** a tag in a line's text: its name, and where its markdown (`#tag` or `#[[tag]]`) starts and how long it is */
export interface TagSpan {
  v: string;
  o: number;
  n: number;
}

/** the key a tag is indexed and compared by */
export const tagKey = (t: string) => t.toLowerCase();

/** the tags in a line's text, in order (formatting included; inline code and macros hold none) */
export function tagSpans(text: string): TagSpan[] {
  const out: TagSpan[] = [];
  const walk = (ns: Inline[]) => {
    for (const n of ns) {
      if (n.t === 'tag') out.push({ v: n.v, o: n.o, n: n.n });
      else if ('c' in n) walk(n.c);
    }
  };
  walk(parseInline(text));
  return out;
}

/** whether `tag` is `from` itself or nested under it (`from/…`) */
export function underTag(tag: string, from: string): boolean {
  const t = tagKey(tag);
  const f = tagKey(from);
  return t === f || t.startsWith(f + '/');
}

/** `tag` after renaming `from` to `to`: `from` becomes `to`, and `from/x` becomes `to/x`; null if it isn't affected */
export function renamedTag(tag: string, from: string, to: string): string | null {
  return underTag(tag, from) ? to + tag.slice(from.length) : null;
}

/** what's wrong with a tag's name, in words, or null when it's a name a tag can have */
export function tagNameProblem(name: string): string | null {
  if (!name) return 'Type a name for the tag.';
  if (name.includes('#')) return 'Leave out the #.';
  if (/\s/.test(name)) return 'A tag has no spaces: use - or _ instead.';
  if (!/^[\p{L}\p{N}_][\p{L}\p{N}_-]*(\/[\p{L}\p{N}_][\p{L}\p{N}_-]*)*$/u.test(name)) return TAG_NAME_RULE;
  if (/^\d+$/.test(name)) return 'A tag needs a letter, not only numbers.';
  return null;
}

export const TAG_NAME_RULE = 'Use letters, numbers, - and _, and / to nest a tag under another.';

/** a tag's markdown, keeping the bracketed form when the line used it */

/** a replacement in a text: `n` characters from `o` become `rep` */
export interface Edit {
  o: number;
  n: number;
  rep: string;
}

export const applyEdits = (text: string, edits: Edit[]) => {
  let out = '';
  let at = 0;
  for (const e of edits.sort((a, b) => a.o - b.o)) {
    out += text.slice(at, e.o) + e.rep;
    at = e.o + e.n;
  }
  return out + text.slice(at);
};

/**
 * A line's text with tag `from` (and the tags nested under it) renamed to `to`, `{{query}}` macros included;
 * null when nothing in it changes.
 */
export function renameTagInText(text: string, from: string, to: string): string | null {
  const edits: Edit[] = [];
  const walk = (ns: Inline[]) => {
    for (const n of ns) {
      if (n.t === 'tag') {
        const next = renamedTag(n.v, from, to);
        const rep = next === null ? null : tagMarkdown(next, text.startsWith('#[[', n.o));
        if (rep !== null && rep !== text.slice(n.o, n.o + n.n)) edits.push({ o: n.o, n: n.n, rep });
      } else if (n.t === 'macro' && n.name === 'query') {
        // the macro's body is a query; its name has no # in it, so the body can be rewritten whole
        const body = text.slice(n.o + 2, n.o + n.n - 2);
        const next = renameTagInQuery(body, from, to);
        if (next !== null) edits.push({ o: n.o, n: n.n, rep: '{{' + next + '}}' });
      } else if ('c' in n) walk(n.c);
    }
  };
  walk(parseInline(text));
  return edits.length ? applyEdits(text, edits) : null;
}

/**
 * A query (a search, a view's filter, a `{{query}}`) with its `#from` terms renamed to `#to`, read the way the
 * query language reads it: `#` starts a tag up to a space or parenthesis, and quoted text holds none.
 * A prefix term (`#from/`) follows too. Null when nothing changes.
 */
export function renameTagInQuery(q: string, from: string, to: string): string | null {
  let out = '';
  let changed = false;
  let i = 0;
  while (i < q.length) {
    const c = q[i];
    if (c === '"') {
      let j = i + 1;
      while (j < q.length && q[j] !== '"') j += q[j] === '\\' ? 2 : 1;
      out += q.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '#') {
      let j = i + 1;
      while (j < q.length && !/[\s()]/.test(q[j])) j++;
      const raw = q.slice(i + 1, j);
      const bracketed = raw.startsWith('[[') && raw.endsWith(']]');
      const next = renamedTag(bracketed ? raw.slice(2, -2) : raw, from, to);
      const rep = next === null ? null : '#' + (bracketed ? `[[${next}]]` : next);
      if (rep !== null && rep !== '#' + raw) {
        out += rep;
        changed = true;
      } else out += '#' + raw;
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return changed ? out : null;
}

/**
 * The text on either side of something taken out of a line, with the space it leaves tidied: "a #x b" gives
 * "a b", "#x b" gives "b", and "a #x" or "a #x, b" lose the space before it.
 */
export function closeGap(before: string, after: string): [string, string] {
  if ((before === '' || /\s$/.test(before)) && after.startsWith(' ')) return [before, after.slice(1)];
  if (before.endsWith(' ') && (after === '' || /^[\s.,;:!?)]/.test(after))) return [before.slice(0, -1), after];
  return [before, after];
}

/** a line's text without the tag at `span` (only if that's still where it is), or null */
export function removeTagAt(text: string, span: TagSpan): string | null {
  const at = tagSpans(text).find((s) => s.o === span.o && s.n === span.n && tagKey(s.v) === tagKey(span.v));
  if (!at) return null;
  const [before, after] = closeGap(text.slice(0, at.o), text.slice(at.o + at.n));
  return before + after;
}
