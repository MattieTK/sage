// Inline syntax for block text. Text is stored as plain, agent-friendly markdown:
//   **bold** *italic* ~~strike~~ ==highlight== `code` `expr =`
//   [[Page title]]  [[Page title|alias]]  ((blockId))  #tag  #[[multi word tag]]
//   @2026-10-27  @2026-10-27T15:30  @handle  [label](https://url)  https://autolink
//   {{embed [[Page]]}}  {{embed ((blockId))}}  {{query @todo @overdue}}  {{youtube url}}

export type Inline =
  | { t: 'text'; v: string; o?: number }
  | { t: 'bold' | 'italic' | 'strike' | 'mark'; c: Inline[] }
  | { t: 'code'; v: string; o?: number }
  /** `o` and `n` on every token: where its markdown sits in the block's text (comments are anchored through them) */
  | { t: 'page'; title: string; alias?: string; o?: number; n?: number }
  | { t: 'ref'; id: string; o?: number; n?: number }
  /** `o` and `n`: where the tag's markdown (`#tag` or `#[[tag]]`) sits in the block's text */
  | { t: 'tag'; v: string; o: number; n: number }
  | { t: 'date'; v: string; time?: string; o?: number; n?: number }
  | { t: 'mention'; v: string; o?: number; n?: number }
  /** `o` and `n`: where the link's markdown sits in the block's text, so it can be edited in place */
  | { t: 'link'; href: string; label: string; o: number; n: number }
  | { t: 'macro'; name: string; arg: string; o: number; n: number };

const URL_RE = /^https?:\/\/[^\s<>()\[\]]*[^\s<>()\[\].,;:!?'"]/;
const DATE_RE = /^@(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2}))?(?![\w-])/;
const MENTION_RE = /^@([A-Za-z][\w.-]*[\w])(?![\w])|^@([A-Za-z])(?![\w])/;
const TAG_RE = /^#([\p{L}\p{N}_][\p{L}\p{N}_/\-]*)/u;

/**
 * A tag as text: `#name` when the parser reads all of it back as that tag, else `#[[name]]` (spaces, dots,
 * a name of only digits). Writing `#foo.bar` would come back as the tag foo followed by ".bar".
 */
export function tagMarkdown(name: string, bracketed = false): string {
  const m = TAG_RE.exec('#' + name);
  return !bracketed && m && m[1] === name && !/^\d+$/.test(name) ? '#' + name : `#[[${name}]]`;
}

/** A link as markdown: a bare web address when its text is the address, otherwise [text](address). */
export function linkMarkdown(label: string, href: string) {
  const bare = (!label || label === href) && URL_RE.exec(href)?.[0] === href;
  return bare ? href : `[${label || href}](${href})`;
}

// Where parseInline's checks can match: an escape, `code`, {{macro}}, [[page]] or [label](url), ((block)),
// #tag, @date or @mention, a web address, or **bold** ~~strike~~ ==mark== *italic* _italic_.
const MARKUP_START = /[\\`{[(#@*~=_]|https?:\/\//g;

/** a longer line is shown as it was written: finding its markup could take longer than everything else in a workspace */
const MAX_LINE = 20_000;
/** characters read looking for ends that aren't there, before the rest of a line counts as plain text */
const MAX_MISSED = 1_000_000;

/** markup inside markup: far more than anyone writes, and few enough that a run of one character can't fill the stack */
const MAX_NESTED = 20;

export function parseInline(src: string, base = 0): Inline[] {
  return src.length > MAX_LINE ? [{ t: 'text', v: src, o: base }] : parse(src, base, 0, { missed: 0 });
}

/** `spent` is shared by a line and everything nested in it */
function parse(src: string, base: number, depth: number, spent: { missed: number }): Inline[] {
  if (depth > MAX_NESTED) return [{ t: 'text', v: src, o: base }];
  const out: Inline[] = [];
  /** ends already looked for and not found, so not in the rest of the line either */
  const absent = new Set<string>();
  let buf = '';
  let bufStart = 0;
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf, o: base + bufStart });
    buf = '';
  };
  const addChar = (c: string, at: number) => {
    if (!buf) bufStart = at;
    buf += c;
  };
  let i = 0;
  while (i < src.length) {
    // Plain text up to the next character that can start markup goes into the text in one step, rather
    // than through every check below one character at a time.
    MARKUP_START.lastIndex = i;
    const next = MARKUP_START.exec(src)?.index ?? src.length;
    if (next > i) {
      if (!buf) bufStart = i;
      buf += src.slice(i, next);
      i = next;
      continue;
    }
    if (spent.missed > MAX_MISSED) {
      if (!buf) bufStart = i;
      buf += src.slice(i);
      break;
    }
    const ch = src[i];
    const rest = src.slice(i);
    const prev = i > 0 ? src[i - 1] : ' ';
    const boundary = /[\s([{"'>]/.test(prev) || i === 0;

    if (ch === '\\' && i + 1 < src.length && /[*_~=`\[\]()#@{}\\]/.test(src[i + 1])) {
      flush();
      addChar(src[i + 1], i + 1);
      i += 2;
      continue;
    }
    if (ch === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ t: 'code', v: src.slice(i + 1, end), o: base + i + 1 });
        i = end + 1;
        continue;
      }
    }
    if (rest.startsWith('{{') && !absent.has('}}')) {
      const end = src.indexOf('}}', i + 2);
      if (end > 0) {
        const body = src.slice(i + 2, end).trim();
        const sp = body.search(/\s/);
        const name = (sp < 0 ? body : body.slice(0, sp)).toLowerCase();
        const arg = sp < 0 ? '' : body.slice(sp + 1).trim();
        flush();
        out.push({ t: 'macro', name, arg, o: base + i, n: end + 2 - i });
        i = end + 2;
        continue;
      }
      absent.add('}}');
    }
    if (rest.startsWith('[[')) {
      const end = findClose(src, i + 2, '[[', ']]');
      if (end > 0) {
        const inner = src.slice(i + 2, end);
        const bar = inner.indexOf('|');
        flush();
        // in a table the bar is written \|, so it doesn't start a column
        if (bar >= 0) out.push({ t: 'page', title: inner.slice(0, bar).replace(/\\$/, '').trim(), alias: inner.slice(bar + 1).trim(), o: base + i, n: end + 2 - i });
        else out.push({ t: 'page', title: inner.trim(), o: base + i, n: end + 2 - i });
        i = end + 2;
        continue;
      }
      spent.missed += Math.min(rest.length, MAX_TITLE);
    }
    if (rest.startsWith('((')) {
      const m = /^\(\(([A-Za-z0-9_-]{4,})\)\)/.exec(rest);
      if (m) {
        flush();
        out.push({ t: 'ref', id: m[1], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (ch === '[' && !absent.has(']')) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+|[^\s)]+)\)/.exec(rest);
      if (m) {
        flush();
        out.push({ t: 'link', label: m[1], href: m[2], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
      const close = rest.indexOf(']');
      if (close < 0) absent.add(']');
      else spent.missed += /^\[[^\]]*\](\([^\s)]*)?/.exec(rest)![0].length;
    }
    if (ch === '#' && boundary) {
      if (rest.startsWith('#[[') && !absent.has(']]')) {
        const end = src.indexOf(']]', i + 3);
        if (end > 0) {
          flush();
          out.push({ t: 'tag', v: src.slice(i + 3, end), o: base + i, n: end + 2 - i });
          i = end + 2;
          continue;
        }
        absent.add(']]');
      }
      const m = TAG_RE.exec(rest);
      if (m && !/^\d+$/.test(m[1])) {
        flush();
        out.push({ t: 'tag', v: m[1], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (ch === '@' && boundary) {
      const d = DATE_RE.exec(rest);
      if (d) {
        flush();
        out.push({ t: 'date', v: d[1], time: d[2], o: base + i, n: d[0].length });
        i += d[0].length;
        continue;
      }
      const m = MENTION_RE.exec(rest);
      if (m) {
        flush();
        out.push({ t: 'mention', v: m[1] ?? m[2], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if ((ch === 'h') && boundary && (rest.startsWith('http://') || rest.startsWith('https://'))) {
      const m = URL_RE.exec(rest);
      if (m) {
        flush();
        out.push({ t: 'link', href: m[0], label: m[0], o: base + i, n: m[0].length });
        i += m[0].length;
        continue;
      }
    }
    const fmt = matchFormat(src, i, absent, () => (spent.missed += rest.length));
    if (fmt) {
      flush();
      out.push({ t: fmt.t, c: parse(fmt.inner, base + fmt.start, depth + 1, spent) });
      i = fmt.end;
      continue;
    }
    addChar(ch, i);
    i++;
  }
  flush();
  return out;
}

/** a title is never this long; without a limit, a line of unclosed brackets is read to its end for every one of them */
const MAX_TITLE = 2000;
/** titles inside titles: more than anyone nests, and a run of brackets that never close is given up on early */
const MAX_DEPTH = 20;

function findClose(src: string, from: number, open: string, close: string) {
  let depth = 1;
  const end = Math.min(src.length - 1, from + MAX_TITLE);
  for (let j = from; j < end; j++) {
    if (src.startsWith(open, j)) {
      if (++depth > MAX_DEPTH) return -1;
      j++;
    } else if (src.startsWith(close, j)) {
      depth--;
      if (depth === 0) return j;
      j++;
    }
  }
  return -1;
}

function matchFormat(src: string, i: number, absent: Set<string>, miss: () => void): { t: 'bold' | 'italic' | 'strike' | 'mark'; inner: string; end: number; start: number } | null {
  const pairs: [string, 'bold' | 'italic' | 'strike' | 'mark'][] = [
    ['**', 'bold'],
    ['~~', 'strike'],
    ['==', 'mark'],
    ['*', 'italic'],
    ['_', 'italic'],
  ];
  for (const [d, t] of pairs) {
    if (!src.startsWith(d, i)) continue;
    const after = src[i + d.length];
    if (!after || /\s/.test(after)) continue;
    if (d === '_' && i > 0 && /\w/.test(src[i - 1])) continue;
    // Where a longer run of the same character begins changes how the runs after it pair up. Otherwise, an end that
    // wasn't found from an earlier place isn't there from here.
    const alone = src[i - 1] !== d[0] && after !== d[0];
    if (alone && absent.has(d)) continue;
    let j = i + d.length;
    while (true) {
      j = src.indexOf(d, j);
      if (j < 0) {
        if (alone) absent.add(d);
        else miss();
        break;
      }
      // A backslash quotes a delimiter unless it is itself escaped.
      let slash = j;
      while (src[slash - 1] === '\\') slash--;
      if ((j - slash) % 2) {
        j++;
        continue;
      }
      // In ***both*** the first closing star belongs to the inner emphasis.
      if (d === '**' && src.startsWith('***', i) && src[j + 2] === '*' && j > i + 3) j++;
      if (d === '*' && src[j + 1] === '*') {
        j += 2;
        continue;
      }
      if (!/\s/.test(src[j - 1]) && j > i + d.length) {
        if (d === '_' && /\w/.test(src[j + 1] ?? '')) {
          j++;
          continue;
        }
        return { t, inner: src.slice(i + d.length, j), end: j + d.length, start: i + d.length };
      }
      j += d.length;
    }
  }
  return null;
}

/** how a reader sees a token, for labels (search keeps the raw forms: `2026-10-27`, `@ada`) */
export interface PlainTextLabels {
  date?: (date: string, time?: string | null) => string;
  mention?: (handle: string) => string | null;
}

/** flatten tokens back to plain text (for search / previews) */
export function plainText(nodes: Inline[], resolveRef?: (id: string) => string | undefined, labels?: PlainTextLabels): string {
  let s = '';
  for (const n of nodes) {
    switch (n.t) {
      case 'text':
      case 'code':
        s += n.v;
        break;
      case 'bold':
      case 'italic':
      case 'strike':
      case 'mark':
        s += plainText(n.c, resolveRef, labels);
        break;
      case 'page':
        s += n.alias ?? n.title;
        break;
      case 'ref':
        s += resolveRef?.(n.id) ?? '';
        break;
      case 'tag':
        s += '#' + n.v;
        break;
      case 'date':
        s += labels?.date ? labels.date(n.v, n.time) : n.v + (n.time ? ' ' + n.time : '');
        break;
      case 'mention':
        s += labels?.mention?.(n.v) ?? '@' + n.v;
        break;
      case 'link':
        s += n.label;
        break;
      case 'macro':
        break;
    }
  }
  return s;
}

export interface Refs {
  pages: string[]; // titles (as written)
  blocks: string[];
  tags: string[];
  dates: string[];
  times: string[];
  mentions: string[];
  links: string[];
  macros: { name: string; arg: string }[];
}

// Every reference parseInline makes starts with one of these: [[page]] or [label](url), ((block)), {{macro}},
// #tag, @date or @mention, or a web address. Text with none of them holds no references.
const REF_START = /[[({#@]|https?:\/\//;

export function extractRefs(text: string): Refs {
  const r: Refs = { pages: [], blocks: [], tags: [], dates: [], times: [], mentions: [], links: [], macros: [] };
  // The store reads every line's references on load and on every merged edit; most lines have none, and
  // parsing them dominated a workspace's load.
  if (!REF_START.test(text)) return r;
  const walk = (nodes: Inline[]) => {
    for (const n of nodes) {
      if (n.t === 'page') r.pages.push(n.title);
      else if (n.t === 'ref') r.blocks.push(n.id);
      else if (n.t === 'tag') r.tags.push(n.v);
      else if (n.t === 'date') {
        r.dates.push(n.v);
        if (n.time) r.times.push(n.time);
      } else if (n.t === 'mention') r.mentions.push(n.v);
      else if (n.t === 'link') r.links.push(n.href);
      else if (n.t === 'macro') {
        r.macros.push({ name: n.name, arg: n.arg });
        if (n.name === 'embed') walk(parseInline(n.arg));
      } else if ('c' in n) walk(n.c);
    }
  };
  walk(parseInline(text));
  return r;
}

/** rename [[old]] links to [[new]] in text; returns null when unchanged */
export function renamePageLinks(text: string, oldTitle: string, newTitle: string): string | null {
  if (text.length > MAX_LINE) return null; // holds no links
  const lower = oldTitle.toLowerCase();
  let changed = false;
  const res = text.replace(/\[\[([^\]|]+?)(\\?\|[^\]]*)?\]\]/g, (m, title: string, alias?: string) => {
    if (title.trim().toLowerCase() !== lower) return m;
    changed = true;
    return `[[${newTitle}${alias ?? ''}]]`;
  });
  const res2 = res.replace(/#\[\[([^\]]+)\]\]/g, (m, t: string) => {
    if (t.toLowerCase() !== lower) return m;
    changed = true;
    return `#[[${newTitle}]]`;
  });
  return changed ? res2 : null;
}
