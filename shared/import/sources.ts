// The apps Sage imports from, on their own so Settings can list them without loading the importers.
import type { ImportSource } from './common';

export const SOURCES: Record<ImportSource, { name: string; icon: string }> = {
  thymer: { name: 'Thymer', icon: 'ti-clock-hour-4' },
  logseq: { name: 'Logseq', icon: 'ti-hierarchy-2' },
  obsidian: { name: 'Obsidian', icon: 'ti-diamond' },
};
