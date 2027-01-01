// Importing from other apps: Thymer, Logseq and Obsidian. Each reads a ZIP or a folder into a plan
// (nothing written yet, so it can be previewed), and applyImport writes any plan (common.ts).
import type { Workspace } from '../workspace';
import { readEntries, type ExportEntry, type ImportPlan, type ImportSource } from './common';
import { parseLogseqGraph, planLogseqImport } from './logseq';
import { parseObsidianVault, planObsidianImport } from './obsidian';
import { parseThymerExport, planThymerImport } from './thymer';

export { applyImport, groupIssues, type ApplyOptions, type ExportEntry, type ImportIssue, type ImportPlan, type ImportReport, type ImportSource, type ImportSummary, type IssueGroup } from './common';

export { SOURCES } from './sources';

/** which app a set of files came from, by the files only that app writes */
export function detectSource(entries: { path: string }[]): ImportSource | null {
  const paths = entries.map((e) => e.path.replace(/\\/g, '/'));
  if (paths.some((p) => /(^|\/)_plugin\.json$/.test(p))) return 'thymer';
  if (paths.some((p) => /(^|\/)logseq\/config\.edn$/.test(p))) return 'logseq';
  if (paths.some((p) => /(^|\/)\.obsidian\//.test(p))) return 'obsidian';
  // without their settings: a Logseq graph has pages/ and journals/ side by side
  const dirs = new Set(paths.map((p) => p.split('/').slice(-2, -1)[0]));
  if (dirs.has('journals') && dirs.has('pages')) return 'logseq';
  return null;
}

const NOT_ZIP: Record<ImportSource, string> = {
  thymer: 'This is not a ZIP file. Choose the ZIP from Thymer’s Settings → Export → Markdown Export.',
  logseq: 'This is not a ZIP file. Choose a ZIP of your Logseq graph, or the graph’s folder.',
  obsidian: 'This is not a ZIP file. Choose a ZIP of your Obsidian vault, or the vault’s folder.',
};

/**
 * Read a ZIP or a folder and plan its import. The files decide the source when they clearly come
 * from one app (a Logseq graph chosen under Obsidian still imports as Logseq); `chosen` decides
 * otherwise, since a plain folder of Markdown reads as an Obsidian vault as well as anything.
 */
export async function planImport(ws: Workspace, input: Uint8Array | ExportEntry[], chosen: ImportSource): Promise<ImportPlan> {
  const entries = await readEntries(input, NOT_ZIP[chosen]);
  const source = detectSource(entries) ?? chosen;
  switch (source) {
    case 'thymer':
      return planThymerImport(ws, parseThymerExport(entries));
    case 'logseq':
      return planLogseqImport(ws, parseLogseqGraph(entries));
    case 'obsidian':
      return planObsidianImport(ws, parseObsidianVault(entries));
  }
}
