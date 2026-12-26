import type { Page } from '../../../shared/types';

// Work from the displayed order, including unmounted cards in long columns.
export function adjacentCard(columns: Page[][], id: string, key: string): Page | undefined {
  for (let x = 0; x < columns.length; x++) {
    const column = columns[x];
    const y = column.findIndex((p) => p.id === id);
    if (y < 0) continue;
    if (key === 'ArrowUp') return column[y - 1];
    if (key === 'ArrowDown') return column[y + 1];
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
    const dx = key === 'ArrowLeft' ? -1 : 1;
    for (let i = x + dx; columns[i]; i += dx) {
      const next = columns[i];
      if (next.length) return next[Math.min(y, next.length - 1)];
    }
    return;
  }
}
