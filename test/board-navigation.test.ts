import { describe, expect, it } from 'vitest';
import type { Page } from '../shared/types';
import { adjacentCard } from '../src/ui/views/boardNavigation';

const column = (...ids: string[]) => ids.map((id) => ({ id }) as Page);
const columns = [column('a', 'b', 'c'), [], column('d', 'e')];

describe('board keyboard navigation', () => {
  it('skips empty columns, keeping the row or landing on the last available card', () => {
    expect(adjacentCard(columns, 'a', 'ArrowRight')?.id).toBe('d');
    expect(adjacentCard(columns, 'c', 'ArrowRight')?.id).toBe('e');
    expect(adjacentCard(columns, 'e', 'ArrowLeft')?.id).toBe('b');
  });

  it('does not wrap at an edge or select a card after its source disappears', () => {
    expect(adjacentCard(columns, 'a', 'ArrowUp')).toBeUndefined();
    expect(adjacentCard(columns, 'c', 'ArrowDown')).toBeUndefined();
    expect(adjacentCard(columns, 'd', 'ArrowRight')).toBeUndefined();
    expect(adjacentCard(columns, 'hidden', 'ArrowDown')).toBeUndefined();
  });

  it('navigates by the complete column order even past a virtual window', () => {
    const long = column(...Array.from({ length: 180 }, (_, n) => String(n)));
    expect(adjacentCard([long], '104', 'ArrowUp')?.id).toBe('103');
    expect(adjacentCard([long], '104', 'ArrowDown')?.id).toBe('105');
  });
});
