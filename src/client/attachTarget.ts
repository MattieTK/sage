// Where attached files go, and what they become there (src/client/uploads.ts). Apart from the browser, so
// the one-undo-step rule can be tested.
import { isImageType } from '../../shared/files';
import type { Block } from '../../shared/types';
import type { MdNode } from '../../shared/markdown';
import type { Workspace } from '../../shared/workspace';

export type AttachTarget =
  /** new lines at a place in an outline (the end, without `after` or `before`); `replace` is an empty line
      that becomes the first file */
  | { kind: 'lines'; pageId: string; parentId: string | null; after?: string | null; before?: string; replace?: string }
  /** lines that `write` puts in place, in one transaction (pasting over selected lines) */
  | { kind: 'over'; write: (nodes: MdNode[]) => Block[] }
  /** a file or image property: added to its values when it takes several, else replacing its value */
  | { kind: 'prop'; pageId: string; fieldId: string }
  | { kind: 'banner'; pageId: string };

/** what a file becomes in a line. One caption rule everywhere: none, and an image's alt is the file's name. */
export function lineFor(file: { name: string; type: string }, url: string): MdNode {
  return isImageType(file.type) ? { type: 'image', url, text: '', children: [] } : { type: 'file', url, text: file.name, children: [] };
}

/** write what the files become, pointing at their final URLs: one undo step whatever the target */
export function placeFiles(ws: Workspace, target: AttachTarget, files: { file: { name: string; type: string }; url: string }[]): Block[] {
  const store = ws.store;
  const nodes = files.map((f) => lineFor(f.file, f.url));
  return ws.transact(() => {
    switch (target.kind) {
      case 'over':
        return target.write(nodes);
      case 'lines': {
        const out: Block[] = [];
        let rest = nodes;
        let after = target.after;
        const empty = target.replace ? store.block(target.replace) : undefined;
        if (empty && !empty.text?.trim() && empty.type === 'text' && rest.length) {
          const [first, ...others] = rest;
          ws.updateBlock(empty.id, { type: first.type, url: first.url, text: first.text });
          out.push(store.block(empty.id)!);
          after = empty.id;
          rest = others;
        }
        for (const n of rest) {
          const pos = after !== undefined ? { pageId: target.pageId, parentId: target.parentId, after } : { pageId: target.pageId, parentId: target.parentId, before: target.before };
          const b = ws.createBlock(pos, { type: n.type, url: n.url, text: n.text });
          out.push(b);
          after = b.id;
        }
        return out;
      }
      case 'prop': {
        const page = store.page(target.pageId);
        const f = page && store.collection(page.collectionId)?.fields.find((x) => x.id === target.fieldId);
        if (!page || !f) return [];
        const raw = page.props?.[f.id];
        const current = raw == null ? [] : Array.isArray(raw) ? raw : [raw];
        ws.setProp(page.id, f.id, f.many ? [...current, ...files.map((x) => x.url)] : files[0].url);
        return [];
      }
      case 'banner':
        ws.updatePage(target.pageId, { banner: files[0].url });
        return [];
    }
  });
}
