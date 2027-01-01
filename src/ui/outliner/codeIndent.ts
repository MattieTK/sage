// Tab in a code block indents the code, as in any code editor. (⌘; still nests the block itself.)

const UNIT = '  ';

/**
 * Tab (`dir` 1) or Shift+Tab (`dir` -1) in `text` with the selection from `anchor` to `focus`. A caret on its
 * own gets the spaces where it is; with something selected every line it touches moves. Shift+Tab takes one
 * level off the start of those lines. The selection stays on the same characters.
 */
export function indentCode(text: string, anchor: number, focus: number, dir: 1 | -1): { text: string; anchor: number; focus: number } {
  const lo = Math.min(anchor, focus);
  const hi = Math.max(anchor, focus);
  if (dir > 0 && lo === hi) return { text: text.slice(0, lo) + UNIT + text.slice(lo), anchor: lo + UNIT.length, focus: lo + UNIT.length };
  let out = '';
  let at = 0;
  let a = anchor;
  let f = focus;
  for (const line of text.split('\n')) {
    const end = at + line.length;
    // a selection that ends at the very start of a line doesn't include it
    const touched = end >= lo && (at < hi || at === lo);
    const lead = /^(?:\t| {1,2})/.exec(line)?.[0].length ?? 0;
    const by = !touched ? 0 : dir > 0 ? (line ? UNIT.length : 0) : -lead;
    const moved = (p: number) => (by > 0 ? (p > at ? by : 0) : -Math.min(-by, Math.max(0, p - at)));
    a += moved(anchor);
    f += moved(focus);
    out += (at ? '\n' : '') + (by > 0 ? UNIT + line : line.slice(-by));
    at = end + 1;
  }
  return { text: out, anchor: a, focus: f };
}
