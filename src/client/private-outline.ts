import { HLC, uid } from '../../shared/hlc';
import { parseMarkdown, type MdNode } from '../../shared/markdown';
import { Store } from '../../shared/store';
import { Workspace } from '../../shared/workspace';

const PREFIX = 'private:';
export const isPrivateOutline = (key: string) => key.startsWith(PREFIX);

// A private prompt has no workspace frontmatter or stable workspace block
// IDs. Keep those strings as content, and never execute pasted artifacts.
export function instructionNodes(markdown: string) {
  const nodes = parseMarkdown('\n' + markdown).nodes;
  function visit(node: MdNode) {
    if (node.id) {
      node.text += ' ^' + node.id;
      delete node.id;
    }
    if (node.type === 'artifact') {
      node.type = 'code';
      node.lang = 'html';
      node.text = node.html ?? '';
      delete node.html;
    } else if (node.type === 'image') {
      node.type = 'text';
      node.text = `![${node.text}](${node.url})`;
      delete node.url;
    }
    node.children.forEach(visit);
  }
  nodes.forEach(visit);
  return nodes;
}

// The same block operations as a page, with no replicated ops, persistence,
// presence or shared undo entries. Only the owner of the form gets the body.
export function privateOutline(initial: string, edit: (markdown: string) => void) {
  const store = new Store(), clock = new HLC(uid()), actor = { id: 'private', name: 'Private' };
  const seed = new Workspace(store, clock, actor, () => {});
  const page = seed.createPage({ title: '', collectionId: 'private' });
  seed.insertNodes(page.id, instructionNodes(initial));
  // Start undo history after loading, so undo can never remove the page.
  const ws = new Workspace(store, clock, actor, () => {
    const body = ws.pageMarkdown(page.id, { frontmatter: false });
    edit(body === '- ' ? '' : body);
  });
  return { key: PREFIX + page.id, pageId: page.id, ws };
}
