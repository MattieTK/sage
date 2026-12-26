import { parseMarkdown } from '../../shared/markdown';
import { runTool } from '../../shared/tools';
import type { Workspace } from '../../shared/workspace';
import { hostPoll, voteTitle } from './poll';
import { plan } from './sample';

// Replay one fixed example against the disposable workspace. No arguments or
// HTML come from the parent, and the source page is never changed.
export function projectExample(ws: Workspace, source: string, collection: string) {
  let created: Promise<string> | undefined;
  async function build() {
    const notes = await runTool(ws, 'get_page', { page: source }) as { title: string; markdown: string };
    const prep = parseMarkdown(notes.markdown).nodes.find(node => node.text === 'Before the session');
    const tasks = prep?.children.filter(line => line.type === 'text' || line.type === 'task').map(line => line.text) ?? [];
    tasks.push(plan.hostTask);
    const project = await runTool(ws, 'create_page', {
      title: plan.title, collection, properties: { Status: 'Planned' },
      markdown: '- Before the session\n- From [[' + notes.title + ']]',
    }) as { id: string };
    const heading = ws.store.childrenOf(project.id, null)[0];
    await runTool(ws, 'update_block', { block: heading.id, type: 'heading', level: 2 });
    await runTool(ws, 'insert_markdown', {
      page: project.id, parentBlock: heading.id,
      markdown: tasks.map(task => '- [ ] ' + task).join('\n'),
    });
    await runTool(ws, 'create_artifact', { page: project.id, title: voteTitle, html: hostPoll });
    return project.id;
  }
  // Reopening the example keeps the visitor's edits, including checked tasks.
  return () => created ??= build();
}
