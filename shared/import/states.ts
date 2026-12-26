// A Sage JSON export, on its way back in. The file may be someone else's, so what it holds is checked, and nothing in
// it starts working by being imported: code and CSS wait for review as they always do, and agents come in switched off.
import { AGENT_FIELDS, AGENTS_COLLECTION, isAgentPage } from '../agents';
import { validImport } from '../ops';
import { isProp, propField } from '../page-props';
import type { EntityState } from '../store';
import type { Workspace } from '../workspace';

const ENABLED = AGENT_FIELDS.enabled;

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A page's properties are in its `props` map, and each one edited since also has a field of its own. Written
 * together as one edit, the fields would be taken as everything that changed and the rest of the map dropped.
 */
function oneEdit(s: EntityState): EntityState {
  if (s.k !== 'page' || !record(s.f.props)) return s;
  return { ...s, f: Object.fromEntries(Object.entries(s.f).filter(([name]) => !isProp(name) && name !== 'propsBase')) };
}

function switchedOff(s: EntityState): EntityState {
  // what new agents start as
  if (s.k === 'collection' && s.id === AGENTS_COLLECTION && record(s.f.template) && record(s.f.template.props) && s.f.template.props[ENABLED])
    return { ...s, f: { ...s.f, template: { ...s.f.template, props: { ...s.f.template.props, [ENABLED]: false } } } };
  if (s.k !== 'page') return s;
  const props = s.f.props as Record<string, unknown> | null | undefined;
  const inMap = !!props && typeof props === 'object' && !!props[ENABLED];
  const alone = !!s.f[propField(ENABLED)];
  if (!inMap && !alone) return s;
  return { ...s, f: { ...s.f, ...(inMap ? { props: { ...props, [ENABLED]: false } } : {}), ...(alone ? { [propField(ENABLED)]: false } : {}) } };
}

/** write an export's entities as this person's edits, in one undo step; says how many, and how many agents it switched off */
export function importStates(ws: Workspace, states: unknown): { items: number; agentsOff: number } {
  if (!validImport(states)) throw new Error('This isn’t a Sage JSON export, or it’s damaged.');
  // another device's upload in progress means nothing here
  const kept = states.filter((s) => !(s.k === 'setting' && s.id.startsWith('upload:'))).map(oneEdit);
  const off = kept.map(switchedOff);
  // agents left switched on whose settings or instructions the file wrote to, or took lines from
  const changed = new Set<string>();
  const above = (id: string) => {
    const seen = new Set<string>();
    for (let b = ws.store.blocks.get(id); b && !seen.has(b.id); b = b.parentId ? ws.store.blocks.get(b.parentId) : undefined) {
      seen.add(b.id);
      changed.add(b.pageId);
    }
  };
  let stopped = 0;
  ws.transact(() => {
    for (const s of off) if (s.k === 'block') above(s.id);
    for (const s of off) ws.writeRaw(s.k, s.id, s.f);
    for (const s of off) if (s.k === 'block') above(s.id);
      else if (s.k === 'page') changed.add(s.id);
    for (const id of changed) {
      const page = ws.store.pages.get(id);
      if (!isAgentPage(page) || !page.props?.[ENABLED]) continue;
      ws.writeRaw('page', id, { [propField(ENABLED)]: false });
      stopped++;
    }
  });
  return { items: off.length, agentsOff: stopped + off.filter((s, i) => s !== kept[i] && s.k === 'page').length };
}
