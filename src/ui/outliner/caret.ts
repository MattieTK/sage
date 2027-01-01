// Where a click or a text selection falls in a line (or a table's cell) being read, as the editor counts it.

/** A DOM point as a visible-character offset into a line's text, the way the editor counts them. A point
    outside the line (a selection dragged past its start or end) is clamped to that end (-1). */
export function offsetIn(host: HTMLElement, node: Node, off: number): number {
  if (!host.contains(node)) {
    const all = document.createRange();
    all.selectNodeContents(host);
    return all.comparePoint(node, off) < 0 ? 0 : -1;
  }
  if (node.parentElement?.closest('.calc-result, .ref-count')) return -1;
  const r = document.createRange();
  r.setStart(host, 0);
  r.setEnd(node, off);
  return r.toString().length;
}

/** the caret a click puts in the text of `host`; -1 (its end) when the click isn't on its text */
export function caretAt(host: HTMLElement, x: number, y: number): number {
  // Safari has the older of the two
  const doc = document as { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    return pos && host.contains(pos.offsetNode) ? offsetIn(host, pos.offsetNode, pos.offset) : -1;
  }
  const r = doc.caretRangeFromPoint?.(x, y);
  return r && host.contains(r.startContainer) ? offsetIn(host, r.startContainer, r.startOffset) : -1;
}
