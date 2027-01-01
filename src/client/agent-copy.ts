import { AGENTS_COLLECTION, AGENT_FIELDS, DEFAULT_BACKGROUND_MODEL, ensureAgentsCollection } from '../../shared/agents';
import type { GrantChange, PersonalPage } from '../../shared/connections';
import type { Workspace } from '../../shared/workspace';
import { instructionNodes } from './private-outline';

export type CopyText = Pick<PersonalPage, 'name' | 'instructions'>;

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

// Construct both destinations from an allowlist. Never spread a source page,
// which can carry one-off notes, a model choice and other runtime settings.
export function personalCopy({ name, instructions }: CopyText): GrantChange {
  return {
    page: { name: name.trim(), instructions, model: DEFAULT_BACKGROUND_MODEL },
    grants: [],
    settings: { enabled: false, schedule: '', timezone: timezone(), memory: '', next: '', sites: [] },
  };
}

export function workspaceCopy(ws: Workspace, { name, instructions }: CopyText) {
  // Strip structural ids and treat frontmatter as instructions. Override
  // the collection template even when it enables a recurring MCP event.
  const nodes = instructionNodes(instructions);
  return ws.transact(() => {
    ensureAgentsCollection(ws);
    const page = ws.createPage({
      collectionId: AGENTS_COLLECTION, title: name.trim(), markdown: '',
      props: {
        [AGENT_FIELDS.enabled]: false, [AGENT_FIELDS.schedule]: '', [AGENT_FIELDS.timezone]: timezone(),
        [AGENT_FIELDS.model]: DEFAULT_BACKGROUND_MODEL, [AGENT_FIELDS.via]: 'sage',
      },
    });
    ws.insertNodes(page.id, nodes);
    return page.id;
  }, 'createPage');
}
