// Markdown <-> Lexical. Blocks are stored as markdown strings; while a block is being edited it is a
// single Lexical paragraph of text, formatted text and token nodes.
import {
  $getRoot,
  createState,
  $getState,
  $setState,
  $createParagraphNode,
  $createTextNode,
  $createLineBreakNode,
  $isTextNode,
  $isLineBreakNode,
  $isElementNode,
  $getSelection,
  $isRangeSelection,
  $createRangeSelection,
  $setSelection,
  type ElementNode,
  type TextNode,
  type PointType,
  type TextFormatType,
} from 'lexical';
import { parseInline, type Inline } from '../../../../shared/inline';
import { $createPageLinkNode, $createTagNode, $createDateNode, $createMentionNode, $createBlockRefNode, $createExtLinkNode, $isTokenNode } from './nodes';

import { dateLabel, mentionLabel, blockRefLabel } from '../tokens';
import type { Chip } from '../chips';
export { dateLabel };

// Chips and escaped punctuation are atomic. Preserve the spelling we read until
// that node is replaced, including explicit link syntax and bracketed tags.
const source = createState('markdown', { parse: value => typeof value === 'string' ? value : '' });

function spelling(src: string, n: { o?: number; n?: number }) {
  return src.slice(n.o!, n.o! + n.n!);
}

function appendText(parent: ElementNode, text: string, formats: TextFormatType[]) {
  const parts = text.split('\n');
  parts.forEach((p, i) => {
    if (i > 0) parent.append($createLineBreakNode());
    if (!p) return;
    const t = $createTextNode(p);
    for (const f of formats) t.toggleFormat(f);
    parent.append(t);
  });
}

function appendNodes(parent: ElementNode, nodes: Inline[], formats: TextFormatType[], src: string) {
  const chip = (node: TextNode, n: { o?: number; n?: number }) => {
    for (const f of formats) node.toggleFormat(f);
    parent.append($setState(node, source, spelling(src, n)));
  };
  for (const n of nodes) {
    switch (n.t) {
      case 'text':
        // parseInline starts a fresh text span at each escaped character.
        if (n.o && src[n.o - 1] === '\\') {
          const literal = $createTextNode(n.v[0]).setMode('token');
          for (const f of formats) literal.toggleFormat(f);
          parent.append($setState(literal, source, '\\' + n.v[0]));
          appendText(parent, n.v.slice(1), formats);
        } else appendText(parent, n.v, formats);
        break;
      case 'bold':
        appendNodes(parent, n.c, [...formats, 'bold'], src);
        break;
      case 'italic':
        appendNodes(parent, n.c, [...formats, 'italic'], src);
        break;
      case 'strike':
        appendNodes(parent, n.c, [...formats, 'strikethrough'], src);
        break;
      case 'mark':
        appendNodes(parent, n.c, [...formats, 'highlight'], src);
        break;
      case 'code':
        appendText(parent, n.v, [...formats, 'code']);
        break;
      case 'page':
        if (!n.title) appendText(parent, spelling(src, n), formats);
        else chip($createPageLinkNode(n.title, n.alias ?? null), n);
        break;
      case 'tag':
        chip($createTagNode(n.v), n);
        break;
      case 'date':
        chip($createDateNode(n.v, n.time ?? null, dateLabel(n.v, n.time)), n);
        break;
      case 'mention': {
        const label = mentionLabel(n.v);
        if (label) chip($createMentionNode(n.v, label), n);
        else appendText(parent, '@' + n.v, formats);
        break;
      }
      case 'ref':
        chip($createBlockRefNode(n.id, blockRefLabel(n.id)), n);
        break;
      case 'link':
        chip($createExtLinkNode(n.href, n.label, n.label === n.href), n);
        break;
      case 'macro':
        // macros stay editable raw text while editing
        appendText(parent, spelling(src, n), formats);
        break;
    }
  }
}

/** replace the editor content with a block's markdown */
export function $importMarkdown(text: string, raw = false) {
  const root = $getRoot();
  root.clear();
  const p = $createParagraphNode();
  if (raw) appendText(p, text, []);
  else appendNodes(p, parseInline(text), [], text);
  root.append(p);
}

const WRAP: [TextFormatType, string][] = [
  ['code', '`'],
  ['highlight', '=='],
  ['strikethrough', '~~'],
  ['italic', '*'],
  ['bold', '**'],
];

function textToMarkdown(n: TextNode | null, text: string, raw: boolean): string {
  if (raw || !n || !text || !n.getFormat()) return text;
  const code = n.hasFormat('code');
  const lead = code ? '' : /^\s*/.exec(text)![0];
  const trail = code ? '' : /\s*$/.exec(text.slice(lead.length))![0];
  let core = text.slice(lead.length, text.length - trail.length);
  if (!core) return text;
  for (const [f, m] of WRAP) if (n.hasFormat(f)) core = m + core + m;
  return lead + core + trail;
}

/** Save each run once. Only the fragments on either side of a selection need their own
 * balanced marks for Enter. Joining those fragments would save **ab****cd** for **abcd**. */
export function $markdownSelection(raw = false) {
  const sel = $getSelection();
  const range = $isRangeSelection(sel) ? sel : null;
  const backward = range?.isBackward();
  const start = backward ? range?.focus : range?.anchor;
  const end = backward ? range?.anchor : range?.focus;
  let md = '';
  let before: string | undefined;
  let after: string | undefined;
  // One formatted run may span several Lexical nodes, e.g. around an
  // escaped #. Mark selection boundaries in its source before wrapping it.
  let run: TextNode | null = null;
  let text = '';
  let suffix: number | undefined;
  const flush = () => {
    if (!text) return;
    const whole = textToMarkdown(run, text, raw);
    md += whole;
    if (suffix !== undefined) after = textToMarkdown(run, text.slice(suffix), raw);
    else if (after !== undefined) after += whole;
    suffix = undefined;
    text = '';
    run = null;
  };
  const boundary = (key: string, offset: number) => {
    if (start?.key === key && start.offset === offset) before = md + textToMarkdown(run, text, raw);
    if (end?.key === key && end.offset === offset) suffix = text.length;
  };
  for (const [pi, para] of $getRoot().getChildren().entries()) {
    if (pi) text = '\n';
    if (!$isElementNode(para)) continue;
    boundary(para.getKey(), 0);
    for (const [i, k] of para.getChildren().entries()) {
      if ($isLineBreakNode(k)) {
        flush();
        text = '\n';
      } else if ($isTextNode(k)) {
        if (!run || run.getFormat() !== k.getFormat()) flush();
        run = k;
        // A chip's visible label and an escaped character can differ in length
        // from their source. A selection through either keeps it whole.
        const atomic = k.isToken();
        const src = (atomic && $getState(k, source)) || ($isTokenNode(k) ? k.toMarkdown() : k.getTextContent());
        if (start?.key === k.getKey()) {
          const at = atomic ? (start.offset === k.getTextContentSize() ? src.length : 0) : start.offset;
          before = md + textToMarkdown(run, text + src.slice(0, at), raw);
        }
        if (end?.key === k.getKey()) {
          const at = atomic ? (end.offset === 0 ? 0 : src.length) : end.offset;
          suffix = text.length + at;
        }
        text += src;
      }
      boundary(para.getKey(), i + 1);
    }
    flush();
  }
  return { md, before: before ?? md, after: after ?? '', selected: !!range && !range.isCollapsed() };
}

export function $exportMarkdown(raw = false): string {
  return $markdownSelection(raw).md;
}

/** caret position in visible characters from the start of the block */
export function $getCaretOffset(end: 'anchor' | 'focus' = 'anchor'): number {
  const sel = $getSelection();
  if (!$isRangeSelection(sel)) return 0;
  const anchor = sel[end];
  let n = 0;
  for (const para of $getRoot().getChildren()) {
    if (!$isElementNode(para)) continue;
    if (anchor.type === 'element' && anchor.key === para.getKey()) {
      const kids = para.getChildren().slice(0, anchor.offset);
      return n + kids.reduce((s, k) => s + k.getTextContentSize(), 0);
    }
    for (const k of para.getChildren()) {
      if (k.getKey() === anchor.key) return n + anchor.offset;
      n += k.getTextContentSize();
    }
    n += 1;
  }
  return n;
}

export function $textLength(): number {
  return $getRoot().getTextContentSize();
}

/** put the caret at a visible-character offset (-1 = end), or select from `offset` to `focus` */
export function $setCaretOffset(offset: number, focus = offset) {
  const root = $getRoot();
  const para = root.getFirstChild();
  if (!para || !$isElementNode(para)) return;
  const len = root.getTextContentSize();
  const end = (o: number) => (o < 0 || o > len ? len : o);
  const [a, f] = [end(offset), end(focus)];
  const sel = $createRangeSelection();
  // an end inside a token moves outwards, so a selection keeps the whole token; a caret goes after it
  // unless it's at the token's very start
  const [lo, hi] = a <= f ? [sel.anchor, sel.focus] : [sel.focus, sel.anchor];
  const format = $setPoint(para, lo, Math.min(a, f), a === f ? 'caret' : 'start');
  $setPoint(para, hi, Math.max(a, f), a === f ? 'caret' : 'end');
  if (a === f) sel.setFormat(format);
  $setSelection(sel);
}

function $setPoint(para: ElementNode, point: PointType, offset: number, side: 'caret' | 'start' | 'end') {
  let n = 0;
  const kids = para.getChildren();
  for (let i = 0; i < kids.length; i++) {
    const k = kids[i];
    const size = k.getTextContentSize();
    // a selection's start belongs to the node it begins, not the one it follows
    if (offset < n + size || (offset === n + size && side !== 'start')) {
      if ($isTextNode(k) && !$isTokenNode(k)) point.set(k.getKey(), offset - n, 'text');
      // tokens and line breaks: place the point beside them
      else point.set(para.getKey(), offset === n || side === 'start' ? i : i + 1, 'element');
      // A chip can split a single formatted run. At a node boundary keep
      // only formats shared by both neighbours, so closing **bold** ends it.
      if (side !== 'caret' || !$isTextNode(k) || offset === n) return 0;
      if (offset < n + size && !k.isToken()) return k.getFormat();
      const next = kids[i + 1];
      return $isTextNode(next) ? k.getFormat() & next.getFormat() : 0;
    }
    n += size;
  }
  point.set(para.getKey(), kids.length, 'element');
  return 0;
}

/** number of formatted/structured pieces in a parsed string (used to decide when to auto-format) */
export function structureCount(nodes: Inline[]): number {
  let c = 0;
  for (const n of nodes) {
    if (n.t === 'text' || n.t === 'macro') continue;
    if (n.t === 'page' && !n.title) continue;
    c++;
    if ('c' in n) c += structureCount(n.c);
  }
  return c;
}

/** what a chip stands for, as one string, so the editor's chips and the pieces of the text compare */
function chipKey(c: Chip): string {
  switch (c.t) {
    case 'page':
      return 'page:' + c.title;
    case 'ref':
      return 'ref:' + c.id;
    case 'link':
      return 'link:' + c.href;
    case 'date':
      return `date:${c.v}T${c.time ?? ''}`;
    default:
      return `${c.t}:${c.v}`;
  }
}

/** the chips a line's text makes when it's read (as appendNodes makes them), by chipKey */
function textChips(nodes: Inline[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.t === 'page') n.title && out.push('page:' + n.title);
    else if (n.t === 'tag' || n.t === 'mention') (n.t === 'tag' || mentionLabel(n.v)) && out.push(`${n.t}:${n.v}`);
    else if (n.t === 'date') out.push(`date:${n.v}T${n.time ?? ''}`);
    else if (n.t === 'ref') out.push('ref:' + n.id);
    else if (n.t === 'link') out.push('link:' + n.href);
    else if ('c' in n) textChips(n.c, out);
  }
  return out;
}

/**
 * Whether a chip in the editor no longer stands for what the line's text says. A chip is one piece, but
 * the text it's saved as runs into what's typed beside it: "bar" typed right after #foo saves #foobar (a
 * different tag) and "x" typed right before it saves x#foo (no tag at all), while the editor still showed
 * #foo. The text is what's kept and what every other view reads, so the editor is brought in line with it.
 */
export function $staleChips(md: string): boolean {
  let left: string[] | null = null;
  for (const para of $getRoot().getChildren()) {
    if (!$isElementNode(para)) continue;
    for (const k of para.getChildren()) {
      if (!$isTokenNode(k)) continue;
      left ??= textChips(parseInline(md));
      const i = left.indexOf(chipKey(k.chip()));
      if (i < 0) return true;
      left.splice(i, 1);
    }
  }
  return false;
}

export function $editorStructureCount(): number {
  let c = 0;
  for (const para of $getRoot().getChildren()) {
    if (!$isElementNode(para)) continue;
    let format = 0;
    for (const k of para.getChildren()) {
      if ($isTokenNode(k)) c++;
      // Count the same runs we wrap in $markdownSelection, even across chips.
      if (!$isTextNode(k)) format = 0;
      else if (format !== k.getFormat()) {
        format = k.getFormat();
        for (const [f] of WRAP) if (k.hasFormat(f)) c++;
      }
    }
  }
  return c;
}

/** the text a block shows while editing (labels instead of markup); caret offsets index into this */
export function visibleText(text: string, raw = false): string {
  if (raw) return text;
  const walk = (nodes: Inline[]): string =>
    nodes
      .map((n) => {
        switch (n.t) {
          case 'text':
          case 'code':
            return n.v;
          case 'bold':
          case 'italic':
          case 'strike':
          case 'mark':
            return walk(n.c);
          case 'page':
            return n.title ? (n.alias ?? n.title) : spelling(text, n);
          case 'tag':
            return '#' + n.v;
          case 'date':
            return dateLabel(n.v, n.time);
          case 'mention':
            return mentionLabel(n.v) ?? '@' + n.v;
          case 'ref':
            return blockRefLabel(n.id);
          case 'link':
            return n.label;
          case 'macro':
            return spelling(text, n);
        }
      })
      .join('');
  return walk(parseInline(text));
}
