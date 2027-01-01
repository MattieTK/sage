// Markdown written as a document (Obsidian notes, the unbulleted text in a Logseq page) → an outline.
//
// Sage is an outliner, so the document's structure becomes nesting:
//   - a heading owns the lines under it until the next heading of the same or a higher level;
//   - list items nest by indentation, and text indented under an item belongs to it;
//   - a paragraph (lines up to a blank line) is one block, its line breaks kept;
//   - quotes, callouts (`> [!note] Title`), fences, `$$` maths, tables and rules are one block each.
// Inline text is left as written: each importer converts it for its own dialect.

export type DocKind = 'text' | 'heading' | 'task' | 'numbered' | 'quote' | 'callout' | 'code' | 'math' | 'table' | 'divider';

export interface DocNode {
  kind: DocKind;
  text: string;
  /** heading level */
  level?: number;
  /** task marker, the character between the brackets */
  marker?: string;
  /** code language; callout type */
  lang?: string;
  /** `^anchor` at the end of the block (Obsidian block ids) */
  anchor?: string;
  children: DocNode[];
  /** 1-based line in the file */
  line: number;
}

export interface DocOptions {
  /** read Obsidian's `^anchor` block ids and `%%comments%%` */
  obsidian?: boolean;
  /** report what the outline can't hold */
  note?: (code: 'comment', line: number) => void;
}

const LIST = /^([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*$)/;
const FENCE = /^(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING = /^(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/;
const RULE = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ANCHOR = /\s\^([A-Za-z0-9-]+)\s*$/;

const columns = (ws: string) => {
  let n = 0;
  for (const c of ws) n = c === '\t' ? n + 4 - (n % 4) : n + 1;
  return n;
};

/** drop `n` columns of indentation from a line */
function dedent(line: string, n: number): string {
  let cols = 0;
  let i = 0;
  while (i < line.length && cols < n && (line[i] === ' ' || line[i] === '\t')) {
    cols = line[i] === '\t' ? cols + 4 - (cols % 4) : cols + 1;
    i++;
  }
  return line.slice(i);
}

export function parseDocument(lines: string[], start = 0, opts: DocOptions = {}, lineOffset = 0): DocNode[] {
  const roots: DocNode[] = [];
  type Frame = { node: DocNode; heading?: number; item?: { indent: number; content: number } };
  const stack: Frame[] = [];
  /** the paragraph or list item that the next line could continue */
  let open: { node: DocNode; indent: number; item: boolean } | null = null;
  let blankBefore = false;

  const parentFor = (indent: number, isItem: boolean): DocNode[] => {
    // an item belongs to the nearest item it's indented past; other blocks to the item whose text they line up under
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (!top.item) break;
      if (isItem ? indent > top.item.indent : indent >= top.item.content) break;
      stack.pop();
    }
    const top = stack[stack.length - 1];
    return top ? top.node.children : roots;
  };
  const place = (node: DocNode, indent: number, item?: { content: number }) => {
    parentFor(indent, !!item).push(node);
    if (item) stack.push({ node, item: { indent, content: item.content } });
  };
  const anchor = (node: DocNode) => {
    if (!opts.obsidian) return;
    const m = ANCHOR.exec(node.text);
    if (m) {
      node.anchor = m[1];
      node.text = node.text.slice(0, m.index).trimEnd();
    }
  };

  let inComment = false;
  for (let i = start; i < lines.length; i++) {
    let raw = lines[i];
    const lineNo = i + 1 + lineOffset;

    // %% comments %% (Obsidian), which may span lines
    if (opts.obsidian && (inComment || raw.includes('%%'))) {
      let out = '';
      let rest = raw;
      while (rest) {
        const at = rest.indexOf('%%');
        if (inComment) {
          if (at < 0) {
            rest = '';
            break;
          }
          inComment = false;
          rest = rest.slice(at + 2);
        } else {
          if (at < 0) {
            out += rest;
            break;
          }
          out += rest.slice(0, at);
          inComment = true;
          opts.note?.('comment', lineNo);
          rest = rest.slice(at + 2);
        }
      }
      if (!out.trim() && raw.trim()) continue;
      raw = out.trimEnd();
    }

    if (!raw.trim()) {
      blankBefore = true;
      if (open && !open.item) open = null;
      continue;
    }
    const indentStr = /^[ \t]*/.exec(raw)![0];
    const indent = columns(indentStr);
    const body = raw.slice(indentStr.length);
    const wasBlank = blankBefore;
    blankBefore = false;

    // fenced code (and $$ maths), at any depth
    const fence = FENCE.exec(body);
    const math = /^\$\$/.test(body);
    if (fence || math) {
      const close = fence ? fence[1] : '$$';
      const code: string[] = [];
      let j = i + 1;
      let firstLine = '';
      if (math) {
        const inline = body.slice(2);
        const end = inline.indexOf('$$');
        if (end >= 0) {
          // $$ … $$ on one line
          place({ kind: 'math', text: inline.slice(0, end).trim(), children: [], line: lineNo }, indent);
          open = null;
          continue;
        }
        firstLine = inline.trim();
      }
      if (firstLine) code.push(firstLine);
      for (; j < lines.length; j++) {
        const l = lines[j];
        if (l.trim().startsWith(close) && (math || /^\s*(`{3,}|~{3,})\s*$/.test(l) && l.trim().length >= close.length)) break;
        code.push(dedent(l, indent));
      }
      place({ kind: math ? 'math' : 'code', text: code.join('\n'), lang: fence ? fence[2] || undefined : 'latex', children: [], line: lineNo }, indent);
      open = null;
      i = j;
      continue;
    }

    // a list item
    const li = LIST.exec(body);
    if (li && !RULE.test(body)) {
      const marker = li[1];
      let text = li[2] ?? '';
      const content = indent + marker.length + 1 + (/^[ \t]*/.exec(raw.slice(indentStr.length + marker.length))![0].length - 1);
      let kind: DocKind = /\d/.test(marker) ? 'numbered' : 'text';
      let taskMarker: string | undefined;
      const task = /^\[(.)\](?:[ \t]+(.*)|$)/.exec(text);
      if (task) {
        kind = 'task';
        taskMarker = task[1];
        text = task[2] ?? '';
      }
      const node: DocNode = { kind, text, marker: taskMarker, children: [], line: lineNo };
      anchor(node);
      place(node, indent, { content });
      open = { node, indent: content, item: true };
      continue;
    }

    // a setext underline turns the one-line paragraph above it into a heading
    if (open && !open.item && !wasBlank && /^(=+|-+)\s*$/.test(body) && !open.node.text.includes('\n')) {
      open.node.kind = 'heading';
      open.node.level = body.startsWith('=') ? 1 : 2;
      const parent = stack.length ? stack[stack.length - 1].node.children : roots;
      parent.splice(parent.indexOf(open.node), 1);
      placeHeading(open.node);
      open = null;
      continue;
    }

    // a line that continues the open paragraph or item (no blank line in between: lazy continuation)
    if (open && !wasBlank && !HEADING.test(body) && !/^>/.test(body) && !RULE.test(body) && !/^\|/.test(body)) {
      open.node.text += '\n' + body;
      anchor(open.node);
      continue;
    }

    // headings own their section; they end any list
    const h = HEADING.exec(body);
    if (h && indent < 4) {
      const node: DocNode = { kind: 'heading', text: h[2] ?? '', level: h[1].length, children: [], line: lineNo };
      anchor(node);
      placeHeading(node);
      open = null;
      continue;
    }

    if (RULE.test(body)) {
      place({ kind: 'divider', text: '', children: [], line: lineNo }, indent);
      open = null;
      continue;
    }

    // > quotes and > [!type] callouts: the run of lines that start with >
    if (/^>/.test(body)) {
      const inner: string[] = [];
      let j = i;
      for (; j < lines.length; j++) {
        const t = dedent(lines[j], indent);
        if (!/^>/.test(t)) break;
        inner.push(t.replace(/^> ?/, ''));
      }
      i = j - 1;
      const callout = /^\[!([A-Za-z-]+)\]([+-]?)[ \t]*(.*)$/.exec(inner[0]);
      if (callout) {
        const node: DocNode = { kind: 'callout', text: callout[3], lang: callout[1].toLowerCase(), children: parseDocument(inner, 1, opts, lineNo - 1), line: lineNo };
        place(node, indent);
      } else {
        // a quote is one block, unless it holds structure of its own (lists, headings, code)
        const nested = parseDocument(inner, 0, opts, lineNo - 1);
        const simple = nested.length <= 1 && nested.every((n) => n.kind === 'text' && !n.children.length);
        const node: DocNode = { kind: 'quote', text: simple ? (nested[0]?.text ?? '') : '', children: simple ? [] : nested, line: lineNo };
        if (simple) anchor(node);
        place(node, indent);
      }
      open = null;
      continue;
    }

    // a table: the run of lines that start with |
    if (/^\|/.test(body)) {
      const rows: string[] = [];
      let j = i;
      for (; j < lines.length && /^\s*\|/.test(lines[j]); j++) rows.push(lines[j].trim());
      i = j - 1;
      place({ kind: 'table', text: rows.join('\n'), children: [], line: lineNo }, indent);
      open = null;
      continue;
    }

    // a lone ^anchor line names the block above it (after a table or a quote)
    if (opts.obsidian && /^\^[A-Za-z0-9-]+$/.test(body.trim())) {
      const parent = stack.length ? stack[stack.length - 1].node.children : roots;
      const prev = parent[parent.length - 1];
      if (prev && !prev.anchor) prev.anchor = body.trim().slice(1);
      continue;
    }

    // a paragraph
    const node: DocNode = { kind: 'text', text: body, children: [], line: lineNo };
    anchor(node);
    place(node, indent);
    open = { node, indent, item: false };
  }
  return roots;

  function placeHeading(node: DocNode) {
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.heading !== undefined && top.heading < node.level!) break;
      stack.pop();
    }
    (stack.length ? stack[stack.length - 1].node.children : roots).push(node);
    stack.push({ node, heading: node.level });
  }
}

