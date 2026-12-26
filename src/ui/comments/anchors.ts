// A line on screen, matched to the line as it reads (shared/comments.ts), so a place in one can be found in
// the other: the words a person selects become a thread's quote, and a thread's quote becomes a range to tint.
// It works the same over a line being read and the line being edited, because both draw text as text and
// every token (a page link, a tag, a date, a mention, a block reference, a link) as one element of a known
// class. A token is taken whole: a selection that ends inside one takes all of it.
import { readMap, rawAt, type ReadMap, type Seg } from '../../../shared/comments';

const CHIP = '.page-ref, .tag, .date-chip, .mention, .block-ref, .ext-link';
/** drawn beside a line's text, not part of it */
const ASIDE = '.calc-result, .ref-count, .placeholder, .peer-tag, .peer-caret';

interface Leaf {
  chip: boolean;
  node: Node;
  text: string;
}

function leavesOf(host: Node, out: Leaf[] = []): Leaf[] {
  for (const n of host.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) out.push({ chip: false, node: n, text: (n as Text).data });
    else if (n instanceof Element) {
      if (n.matches(ASIDE)) continue;
      if (n.matches(CHIP)) out.push({ chip: true, node: n, text: '' });
      else leavesOf(n, out);
    }
  }
  return out;
}

/** a piece of the line as it reads, and where it is on screen: in a text node, or a whole element */
/** `span`: how many characters of the text node it covers (a token drawn as text can read shorter than it's drawn) */
type Piece = { at: number; len: number; node: Text; from: number; span: number; whole: boolean } | { at: number; len: number; el: Element };

export interface Point {
  node: Node;
  offset: number;
}

export interface LineMap {
  map: ReadMap;
  /** where on screen a range that starts (or, with `end`, ends) at a place in the line as it reads does so */
  point(pos: number, end: boolean): Point | null;
  /** the place in the line as it reads of a point on screen: the start of a selection, or with `end`, its end */
  offset(node: Node, off: number, end: boolean): number;
}

/**
 * Match a line's element to its stored text. Null when what's drawn isn't that text (the editor is ahead of
 * the store for a frame, or shows markdown it hasn't turned into a token yet): try again on the next change.
 */
export function lineMap(host: HTMLElement, text: string): LineMap | null {
  const map = readMap(text);
  const leaves = leavesOf(host);
  const pieces: Piece[] = [];
  let li = 0;
  let lo = 0;
  // past text nodes that are used up or empty (a zero-width space keeps an empty line's height)
  const settle = () => {
    while (li < leaves.length && !leaves[li].chip && lo >= leaves[li].text.replace(/​/g, '').length && (lo > 0 || !leaves[li].text.replace(/​/g, ''))) {
      li++;
      lo = 0;
    }
  };
  const take = (seg: Seg): boolean => {
    if (seg.chip) {
      settle();
      const leaf = leaves[li];
      if (!leaf) return false;
      if (leaf.chip) {
        pieces.push({ at: seg.at, len: seg.read.length, el: leaf.node as Element });
        li++;
        lo = 0;
        return true;
      }
      // a token drawn as plain text: a mention of nobody here, or markdown the editor shows as written
      const shown = [seg.src, seg.read].find((c) => c && leaf.text.startsWith(c, lo));
      if (!shown) return false;
      pieces.push({ at: seg.at, len: seg.read.length, node: leaf.node as Text, from: lo, span: shown.length, whole: true });
      lo += shown.length;
      return true;
    }
    let done = 0;
    while (done < seg.read.length) {
      settle();
      const leaf = leaves[li];
      if (!leaf || leaf.chip) return false;
      const n = Math.min(leaf.text.length - lo, seg.read.length - done);
      if (n <= 0 || leaf.text.substr(lo, n) !== seg.read.substr(done, n)) return false;
      pieces.push({ at: seg.at + done, len: n, node: leaf.node as Text, from: lo, span: n, whole: false });
      lo += n;
      done += n;
    }
    return true;
  };
  for (const seg of map.segs) if (!take(seg)) return null;
  settle();
  if (li < leaves.length) return null;

  const startOf = (p: Piece): Point => ('el' in p ? before(p.el) : { node: p.node, offset: p.from });
  const endOf = (p: Piece): Point => ('el' in p ? after(p.el) : { node: p.node, offset: p.from + p.span });
  return {
    map,
    point(pos, end) {
      for (const p of pieces) {
        if (end ? pos > p.at && pos <= p.at + p.len : pos >= p.at && pos < p.at + p.len) {
          if ('el' in p || p.whole) return end ? endOf(p) : startOf(p);
          return { node: p.node, offset: p.from + (pos - p.at) };
        }
      }
      return null;
    },
    offset(node, off, end) {
      for (const p of pieces) {
        if ('el' in p ? p.el.contains(node) : p.node === node && p.whole) return end ? p.at + p.len : p.at;
        if (!('el' in p) && p.node === node && off >= p.from && off <= p.from + p.len && (end ? off > p.from || p.len === 0 : off < p.from + p.len)) return p.at + (off - p.from);
      }
      // a point between nodes (the edge of an element): the first piece that starts at or after it
      const r = document.createRange();
      try {
        r.setStart(node, off);
      } catch {
        return end ? map.read.length : 0;
      }
      r.collapse(true);
      for (const p of pieces) {
        const s = startOf(p);
        if (r.comparePoint(s.node, s.offset) >= 0) return p.at;
      }
      return map.read.length;
    },
  };
}

const indexIn = (el: Node) => Array.prototype.indexOf.call(el.parentNode!.childNodes, el) as number;
const before = (el: Element): Point => ({ node: el.parentNode!, offset: indexIn(el) });
const after = (el: Element): Point => ({ node: el.parentNode!, offset: indexIn(el) + 1 });

/** the DOM range of a stretch of a line as it reads */
export function rangeOf(lm: LineMap, a: number, b: number): Range | null {
  const s = lm.point(a, false);
  const e = lm.point(b, true);
  if (!s || !e) return null;
  const r = document.createRange();
  try {
    r.setStart(s.node, s.offset);
    r.setEnd(e.node, e.offset);
  } catch {
    return null;
  }
  return r.collapsed ? null : r;
}

/**
 * The words of a line that a selection covers, as a thread keeps them: how they read, and where they begin in
 * the line's stored text. Null when nothing of the line's words is selected, or the line can't be matched.
 */
export function quoteOfSelection(host: HTMLElement, text: string, sel: Selection | null): { quote: string; at: number } | null {
  if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  if (!host.contains(r.startContainer) && !host.contains(r.endContainer)) return null;
  const lm = lineMap(host, text);
  if (!lm || lm.map.opaque) return null;
  let a = host.contains(r.startContainer) ? lm.offset(r.startContainer, r.startOffset, false) : 0;
  let b = host.contains(r.endContainer) ? lm.offset(r.endContainer, r.endOffset, true) : lm.map.read.length;
  const read = lm.map.read;
  while (a < b && /\s/.test(read[a])) a++;
  while (b > a && /\s/.test(read[b - 1])) b--;
  if (b <= a) return null;
  return { quote: read.slice(a, b), at: rawAt(lm.map, a) };
}
