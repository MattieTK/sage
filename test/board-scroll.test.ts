import { describe, expect, it } from 'vitest';
import { EDGE_ZONE, column, edgeSpeed, edges, recall, withKept } from '../src/ui/views/boardScrollState';

describe('a board that scrolls sideways', () => {
  it('fades the edges that have more columns past them', () => {
    // 8 columns of 270 with 12 between them, in a box 1096 wide
    const width = 8 * 270 + 7 * 12;
    expect(edges(0, 1096, width)).toEqual({ left: false, right: true });
    expect(edges(300, 1096, width)).toEqual({ left: true, right: true });
    expect(edges(width - 1096, 1096, width)).toEqual({ left: true, right: false });
  });

  it('fades nothing when every column fits', () => {
    expect(edges(0, 1096, 1096)).toEqual({ left: false, right: false });
    expect(edges(0, 1096, 834)).toEqual({ left: false, right: false });
  });

  it('ignores the fraction of a pixel a zoomed browser leaves at the end', () => {
    expect(edges(1147.6, 1096, 2244)).toEqual({ left: true, right: false });
    expect(edges(0.4, 1096, 2244)).toEqual({ left: false, right: true });
  });
});

describe('a drag held at the edge of a board', () => {
  it('does nothing away from the edges', () => {
    expect(edgeSpeed(500, 296, 1392)).toBe(0);
    expect(edgeSpeed(296 + EDGE_ZONE, 296, 1392)).toBe(0);
    expect(edgeSpeed(1392 - EDGE_ZONE, 296, 1392)).toBe(0);
  });

  it('scrolls towards the edge it is held at, faster the nearer it is', () => {
    const near = edgeSpeed(1392 - 40, 296, 1392);
    const nearer = edgeSpeed(1392 - 10, 296, 1392);
    expect(near).toBeGreaterThan(0);
    expect(nearer).toBeGreaterThan(near);
    expect(edgeSpeed(296 + 10, 296, 1392)).toBe(-nearer);
  });

  it('is fastest at the edge and no faster past it', () => {
    expect(edgeSpeed(1392, 296, 1392)).toBe(900);
    expect(edgeSpeed(1500, 296, 1392)).toBe(900);
    expect(edgeSpeed(0, 296, 1392)).toBe(-900);
  });

  it('keeps a middle on a board narrower than its two strips', () => {
    expect(edgeSpeed(30, 0, 60)).toBe(0);
    expect(edgeSpeed(10, 0, 60)).toBeLessThan(0);
    expect(edgeSpeed(50, 0, 60)).toBeGreaterThan(0);
    expect(edgeSpeed(0, 0, 0)).toBe(0);
  });
});

describe('the rows a long column keeps mounted', () => {
  it('adds the card being dragged, in its place, when the column has scrolled away from it', () => {
    expect(withKept([16, 17, 18, 19], 1)).toEqual([1, 16, 17, 18, 19]);
    expect(withKept([16, 17, 18, 19], 40)).toEqual([16, 17, 18, 19, 40]);
    expect(withKept([3, 4, 9, 10], 6)).toEqual([3, 4, 6, 9, 10]);
  });

  it('changes nothing when the card is in view, or no card of this column is dragged', () => {
    const rows = [16, 17, 18, 19];
    expect(withKept(rows, 17)).toBe(rows);
    expect(withKept(rows, -1)).toBe(rows);
  });
});

describe("a board's scroll memory", () => {
  it('finds a board where it was left when going back to it', () => {
    const b = recall('tickets:board', false);
    b.left = 282;
    column(b, 'doing').top = 7500;
    const again = recall('tickets:board', true);
    expect(again.left).toBe(282);
    expect(column(again, 'doing').top).toBe(7500);
    expect(column(again, 'new').top).toBe(0);
  });

  it('starts at the top when the board is opened anew', () => {
    const b = recall('projects:board', false);
    b.left = 300;
    column(b, 'idea').top = 700;
    const anew = recall('projects:board', false);
    expect(anew.left).toBe(0);
    expect(column(anew, 'idea').top).toBe(0);
  });

  it('gives the same entry when asked twice, so what a board writes is what is found later', () => {
    // React runs a state initialiser twice in development and keeps the first result
    const first = recall('books:board', false);
    const second = recall('books:board', false);
    expect(second).toBe(first);
    first.left = 120;
    expect(recall('books:board', true).left).toBe(120);
  });

  it('keeps boards apart: same view id, different collection', () => {
    recall('projects:v_board', false).left = 300;
    expect(recall('people:v_board', true).left).toBe(0);
  });
});
