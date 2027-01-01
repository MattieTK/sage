import { isListed } from '../../shared/archive';
import { parseInline, plainText, type PlainTextLabels } from '../../shared/inline';
import type { Store } from '../../shared/store';

export interface JournalEntry {
  first: string;
  lines: number;
}

/** Only the day's own outline counts. Scheduled tasks and backlinks live elsewhere.
 * Never resolve references here: their targets can be another member's day or in the trash. */
export function journalEntry(store: Store, user: string, day: string, labels?: PlainTextLabels): JournalEntry | undefined {
  const page = store.journalPage(day, user);
  if (!isListed(page) || page.journalUser !== user || !store.collection(page.collectionId)) return;
  let first = '';
  let lines = 0;
  let fallback = '';
  for (const { block: b } of store.flatten(page.id)) {
    if (b.pageId !== page.id || b.type === 'divider' || b.seed) continue;
    if ((b.createdBy && b.createdBy !== user) || (b.updatedBy && b.updatedBy !== user)) continue;
    const text = b.text?.trim();
    if (!text && !b.url && !b.html) continue;
    lines++;
    if (first) continue;
    // Read the first line as it appears in Sage. Avoid parsing a whole pasted document for a two-line peek.
    if (text) {
      const source = text.slice(0, 512).split('\n', 1)[0];
      first = (b.type === 'code' ? source : plainText(parseInline(source), undefined, labels)).trim();
    }
    fallback ||= b.type === 'image' ? 'Image' : b.type === 'file' ? 'Attachment' : b.type === 'artifact' ? 'Artifact' : 'Linked content';
  }
  if (lines) return { first: first || fallback, lines };
}
