// @vitest-environment happy-dom
// A line on screen matched to the line as it reads (src/ui/comments/anchors.ts): the same answer whether the
// line is drawn by the reading view (text in spans, tokens as elements) or split differently by the editor.
import { describe, it, expect } from 'vitest';
import { lineMap } from '../src/ui/comments/anchors';

const text = 'Ship to **all new** by @2026-12-01, see [[Start here]]';

/** a line as the reading view draws it */
function reading(): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML =
    '<span data-o="0">Ship to </span><strong><span data-o="10">all new</span></strong><span data-o="19"> by </span>' +
    '<span class="date-chip">Tue, Dec 1</span><span data-o="35">, see </span><span class="page-ref">Start here</span><span class="ref-count">3</span>';
  return host;
}

/** the same line as the editor draws it: other spans, text split in other places */
function editing(): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML =
    '<p class="blk-p"><span>Ship </span><span>to </span><strong class="fmt-bold">all new</strong><span> by </span>' +
    '<span class="date-chip">Tue, Dec 1</span><span>, see </span><span class="page-ref">Start here</span></p>';
  return host;
}

describe('a line on screen, matched to the line as it reads', () => {
  for (const [name, make] of [['reading', reading], ['editing', editing]] as const) {
    it(`finds where words begin and end (${name})`, () => {
      const host = make();
      const lm = lineMap(host, text)!;
      expect(lm.map.read).toBe('Ship to all new by @2026-12-01, see Start here');
      // "new by @2026-12-01, see": from inside the bold, across the date, into the text after it
      const a = lm.map.read.indexOf('new by');
      const b = lm.map.read.indexOf(', see') + ', see'.length;
      const s = lm.point(a, false)!;
      const e = lm.point(b, true)!;
      expect((s.node as Text).data.slice(s.offset)).toBe('new');
      expect((e.node as Text).data.slice(0, e.offset)).toBe(', see');
      // and back again
      expect(lm.offset(s.node, s.offset, false)).toBe(a);
      expect(lm.offset(e.node, e.offset, true)).toBe(b);
    });

    it(`takes a token whole (${name})`, () => {
      const host = make();
      const lm = lineMap(host, text)!;
      const chip = host.querySelector('.date-chip')!;
      const at = lm.map.read.indexOf('@2026-12-01');
      // a selection that begins or ends inside the date takes all of it
      expect(lm.offset(chip.firstChild!, 4, false)).toBe(at);
      expect(lm.offset(chip.firstChild!, 4, true)).toBe(at + '@2026-12-01'.length);
      // a range that starts at the date starts before its element, and one that ends at it ends after
      const index = Array.prototype.indexOf.call(chip.parentNode!.childNodes, chip) as number;
      expect(lm.point(at, false)).toEqual({ node: chip.parentNode, offset: index });
      expect(lm.point(at + 3, true)).toEqual({ node: chip.parentNode, offset: index + 1 });
    });
  }

  it('gives up when what is drawn is not the stored text, rather than tint the wrong words', () => {
    const host = reading();
    expect(lineMap(host, text + ' and more')).toBeNull();
    expect(lineMap(host, 'Ship to all new by @2026-12-01, see [[Start here]]')).not.toBeNull();
    host.querySelector('span')!.textContent = 'Shop to ';
    expect(lineMap(host, text)).toBeNull();
  });

  it('matches a token the page draws as plain text (a mention of nobody here)', () => {
    const host = document.createElement('div');
    host.innerHTML = '<span>ask </span><span>@nobody</span><span> today</span>';
    const lm = lineMap(host, 'ask @nobody today')!;
    expect(lm.map.read).toBe('ask @nobody today');
    const p = lm.point(4, false)!;
    expect((p.node as Text).data).toBe('@nobody');
  });
});
