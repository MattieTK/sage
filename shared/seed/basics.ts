// What every workspace has, whatever starter content it began with (or after it's reset): the journal, the
// Agents collection, and Notes as the home for new pages. None of it is starter content, so removing the
// tutorial or the sample data never takes it away.
import type { Workspace } from '../workspace';
import { ensureAgentsCollection } from '../agents';

export const NOTES_COLLECTION = 'notes';

export function ensureBasics(ws: Workspace) {
  ws.transact(() => {
    ws.ensureJournalCollection();
    ensureAgentsCollection(ws);
    const notes = ws.store.collection(NOTES_COLLECTION);
    if (notes?.deleted) ws.restoreCollection(NOTES_COLLECTION);
    else if (!notes) {
      ws.createCollection({
        id: NOTES_COLLECTION,
        name: 'Notes',
        icon: 'ti-notes',
        itemName: 'Note',
        fields: [{ id: 'tags', label: 'Tags', type: 'tag', many: true, icon: 'ti-tag' }],
        views: [
          { id: 'v_list', label: 'List', type: 'list', sortFieldId: 'modified', sortDir: 'desc', showPreviews: true },
          { id: 'v_table', label: 'Table', type: 'table', fieldIds: ['tags'], sortFieldId: 'modified', sortDir: 'desc' },
        ],
        sidebar: { display: 'subpages', sortFieldId: 'modified', sortDir: 'desc' },
      });
    }
    // new pages need somewhere to go
    const current = ws.store.collection(ws.store.setting<string>('defaultCollection'));
    if (!current || current.deleted || current.kind !== 'normal') ws.setSetting('defaultCollection', NOTES_COLLECTION);
  });
}

/** pin pages after the ones already pinned */
export function addPins(ws: Workspace, ids: string[]) {
  const pins = ws.store.setting<string[]>('pins') ?? [];
  ws.setSetting('pins', [...pins, ...ids.filter((id) => !pins.includes(id))]);
}
