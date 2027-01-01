// Renaming a collection rewrites the queries that ask for it by name. A query names a collection in a few
// places: `@Projects`, `@Projects.Status=…`, `@collection=Projects` and `@sort=Projects.Due`. Each is found
// with the query language's own tokenizer, so the same word in quotes, in a value or in a title is left alone.
import { parseInline, type Inline } from './inline';
import { norm } from './pagesearch';
import { KEYWORDS, quoteName, quoteValue, tokenize } from './query';
import { applyEdits, type Edit } from './tags';

/** `q` with the collection `from` called `to`, or null when it doesn't ask for it */
export function renameCollectionInQuery(q: string, from: string, to: string): string | null {
  const same = (s: string) => norm(s) === norm(from);
  const edits: Edit[] = [];
  const edit = (span: [number, number] | undefined, rep: string) => {
    if (span && q.slice(span[0], span[1]) !== rep) edits.push({ o: span[0], n: span[1] - span[0], rep });
  };
  for (const t of tokenize(q)) {
    if (t.k !== 'term' || t.node.type !== 'filter') continue;
    const n = t.node;
    const name = n.name.toLowerCase();
    if (n.prop !== undefined) {
      if (same(n.name)) edit(n.at?.name, quoteName(to));
    } else if (name === 'collection') {
      if (n.value !== undefined && same(n.value)) edit(n.at?.value, quoteValue(to));
    } else if (name === 'sort') {
      // -Projects.Due and Projects.Due:desc both keep their direction
      const m = /^(-?)([^.]+)(\..*)$/.exec(n.value ?? '');
      if (!m || !same(m[2])) continue;
      const dir = /:(?:asc|desc)$/i.exec(m[3])?.[0] ?? '';
      edit(n.at?.value, quoteValue(m[1] + to + m[3].slice(0, m[3].length - dir.length)) + dir);
    } else if (!KEYWORDS.has(name) && same(n.name)) {
      // on its own, a keyword means the filter: a collection called Task is asked for in full
      edit(n.at?.name, KEYWORDS.has(to.toLowerCase()) ? `collection=${quoteValue(to)}` : quoteName(to));
    }
  }
  return edits.length ? applyEdits(q, edits) : null;
}

/** a line's text with every `{{query …}}` in it asking for the collection by its new name, or null */
export function renameCollectionInText(text: string, from: string, to: string): string | null {
  const edits: Edit[] = [];
  const walk = (ns: Inline[]) => {
    for (const n of ns) {
      if (n.t === 'macro' && n.name === 'query') {
        const next = renameCollectionInQuery(text.slice(n.o + 2, n.o + n.n - 2), from, to);
        if (next !== null) edits.push({ o: n.o, n: n.n, rep: '{{' + next + '}}' });
      } else if ('c' in n) walk(n.c);
    }
  };
  walk(parseInline(text));
  return edits.length ? applyEdits(text, edits) : null;
}

/** a ```chart block's source with its `query:` line asking for the collection by its new name, or null */
export function renameCollectionInChart(source: string, from: string, to: string): string | null {
  let changed = false;
  const out = source.replace(/^([ \t]*query[ \t]*:[ \t]*)(.*)$/gim, (line, head: string, q: string) => {
    const next = renameCollectionInQuery(q, from, to);
    if (next === null) return line;
    changed = true;
    return head + next;
  });
  return changed ? out : null;
}
