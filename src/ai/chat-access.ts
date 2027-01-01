import { TOOLS, toolArgs, toolByName, type ToolContext, type ToolDef } from '../../shared/tools';
import type { Workspace } from '../../shared/workspace';
import type { ChatMode } from './state';

export { chatModes, narrower, savedMode, saveMode, type ChatMode } from './state';

// Review new native tools before exposing them. A plugin can claim readOnly or
// even use a native name, so check the definition itself at both boundaries.
const reads = new Set([
  'get_workspace_overview', 'search', 'list_collections', 'list_pages', 'get_page',
  'list_comments', 'get_journal', 'get_backlinks', 'get_slides', 'get_recent_changes',
]);

function allowed(mode: ChatMode, def: ToolDef) {
  if (mode === 'edit') return true;
  if (toolByName.get(def.name) !== def) return false;
  return (def.readOnly && reads.has(def.name)) || (mode === 'suggest' && def.name === 'add_comment');
}

export function chatTools(mode: ChatMode, plugins: () => ToolDef[]) {
  return mode === 'edit' ? [...TOOLS, ...plugins()] : TOOLS.filter(def => allowed(mode, def));
}

// Replying can reopen a resolved thread. Offer only new review notes, and
// never inherit future fields (e.g. assignment) from the full tool.
const reviewFields = ['text', 'block', 'page', 'quote', 'suggestion'];

export function chatSchema(mode: ChatMode, def: ToolDef) {
  if (mode !== 'suggest' || def.name !== 'add_comment') return def;
  const fields = def.inputSchema.properties as Record<string, unknown>;
  return {
    name: def.name,
    description: 'Leave a new review comment on a page or block. For a suggested edit, give the block, the exact quote and its suggested replacement. The writer decides whether to apply it.',
    inputSchema: { ...def.inputSchema, properties: Object.fromEntries(reviewFields.map(k => [k, fields[k]])) },
  };
}

export function runChatTool(mode: ChatMode, ws: Workspace, def: ToolDef, args: Record<string, unknown>, ctx: ToolContext = {}) {
  if (!allowed(mode, def)) throw new Error('This tool is unavailable in the current chat mode.');
  if (mode === 'suggest' && def.name === 'add_comment' &&
      Object.entries(args).some(([k, v]) => !reviewFields.includes(k) || typeof v !== 'string')) {
    throw new Error('Suggest only accepts new page or block comments and suggested edits.');
  }
  return def.run(ws, toolArgs(ws, def, args), ctx);
}
