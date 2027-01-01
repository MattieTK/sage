// Markdown <-> block trees. Export is outline-style ("- " bullets, Logseq/Thymer compatible),
// with optional " ^blockid" suffixes so agents can round-trip edits to specific lines.
import type { Block, BlockType, TaskStatus } from './types';
import { TASK_FLAGS, flagByMarker, flagByStatus } from './types';
import { tableStartsAt } from './rich';

export interface MdNode {
  id?: string;
  text: string;
  type: BlockType;
  level?: number;
  status?: TaskStatus;
  lang?: string;
  url?: string;
  html?: string;
  children: MdNode[];
}

export interface ParsedMarkdown {
  frontmatter: Record<string, string>;
  title?: string;
  nodes: MdNode[];
}

const ID_SUFFIX = /\s\^([A-Za-z0-9_-]{6,})$/;

function parseFrontmatter(lines: string[]): [Record<string, string>, number] {
  const fm: Record<string, string> = {};
  if (lines[0]?.trim() !== '---') return [fm, 0];
  let i = 1;
  for (; i < lines.length; i++) {
    if (lines[i].trim() === '---') return [fm, i + 1];
    const m = /^([^:]+):\s*(.*)$/.exec(lines[i]);
    if (m) fm[m[1].trim()] = m[2].trim().replace(/^"(.*)"$/, '$1');
  }
  return [{}, 0];
}

function lineToNode(raw: string): MdNode {
  let text = raw;
  let id: string | undefined;
  const im = ID_SUFFIX.exec(text);
  if (im) {
    id = im[1];
    text = text.slice(0, im.index);
  }
  let m: RegExpExecArray | null;
  if ((m = /^\[(.)\]\s+(.*)$/s.exec(text))) {
    const flag = flagByMarker(m[1]);
    if (flag) return { id, text: m[2], type: 'task', status: flag.status, children: [] };
  }
  if ((m = /^(#{1,6})\s+(.*)$/s.exec(text))) return { id, text: m[2], type: 'heading', level: m[1].length, children: [] };
  if ((m = /^>\s?(.*)$/s.exec(text))) return { id, text: m[1], type: 'quote', children: [] };
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(text.trim())) return { id, text: '', type: 'divider', children: [] };
  if ((m = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(text.trim()))) return { id, text: m[1], type: 'image', url: m[2], children: [] };
  return { id, text, type: 'text', children: [] };
}

/**
 * Parse markdown into a block tree. Understands outline bullets, numbered lists, tasks with flags,
 * headings (which own the following section when not bulleted), quotes, fences, ::: callouts.
 */
export function parseMarkdown(src: string, opts: { extractTitle?: boolean } = {}): ParsedMarkdown {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const [frontmatter, start] = parseFrontmatter(lines);
  const roots: MdNode[] = [];
  // stack entries: indentation column, node, heading level (for heading ownership)
  type Frame = { indent: number; node: MdNode; heading?: number };
  const stack: Frame[] = [];
  let title: string | undefined;

  const parentFor = (indent: number, headingLevel?: number): MdNode[] => {
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.heading !== undefined && top.indent === -1) {
        // heading section owner
        if (headingLevel !== undefined && headingLevel <= top.heading) {
          stack.pop();
          continue;
        }
        return top.node.children;
      }
      if (top.indent < indent) return top.node.children;
      stack.pop();
    }
    return roots;
  };

  let i = start;
  let para: { indent: number; node: MdNode; bullet?: boolean } | null = null;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      para = null;
      i++;
      continue;
    }
    const indentStr = /^[ \t]*/.exec(line)![0];
    const indent = indentStr.replace(/\t/g, '    ').length;
    const body = line.slice(indentStr.length);

    // fenced code (and ```artifact [Title] HTML artifacts)
    const fence = /^(```+|~~~+)\s*([\w+#.-]*)\s*(.*)$/.exec(body.replace(/^[-*+]\s+/, ''));
    if (fence && /^([-*+]\s+)?(```|~~~)/.test(body)) {
      const bulleted = /^[-*+]\s+/.test(body);
      const marker = fence[1];
      const lang = fence[2] || undefined;
      let rest = (fence[3] ?? '').trim();
      let id: string | undefined;
      const im = ID_SUFFIX.exec(' ' + rest);
      if (im) {
        id = im[1];
        rest = rest.slice(0, Math.max(0, im.index - 1)).trim();
      }
      const code: string[] = [];
      let j = i + 1;
      const contentIndent = bulleted ? indent + 2 : indent;
      while (j < lines.length && !lines[j].trim().startsWith(marker)) {
        code.push(lines[j].slice(Math.min(contentIndent, /^ */.exec(lines[j])![0].length)));
        j++;
      }
      const isArtifact = lang?.toLowerCase() === 'artifact';
      const node: MdNode = isArtifact
        ? { id, text: rest || 'Artifact', type: 'artifact', html: code.join('\n'), children: [] }
        : { id, text: code.join('\n'), type: 'code', lang, children: [] };
      parentFor(indent).push(node);
      stack.push({ indent, node });
      para = null;
      i = j + 1;
      continue;
    }

    // ::: callout blocks
    const callout = /^(?:[-*+]\s+)?:::\s*(\w+)?(?:\s+\^([A-Za-z0-9_-]{6,}))?\s*$/.exec(body);
    if (callout && callout[1]) {
      const node: MdNode = { id: callout[2], text: '', type: 'callout', lang: callout[1], children: [] };
      parentFor(indent).push(node);
      const inner: string[] = [];
      let j = i + 1;
      let depth = 1;
      while (j < lines.length) {
        const t = lines[j].trim();
        if (/^(?:[-*+]\s+)?:::\s*\w+/.test(t)) depth++;
        else if (t === ':::') {
          depth--;
          if (depth === 0) break;
        }
        inner.push(lines[j]);
        j++;
      }
      const sub = parseMarkdown(inner.join('\n'));
      if (sub.nodes.length && !sub.nodes[0].id && sub.nodes[0].type === 'text' && !sub.nodes[0].children.length) {
        node.text = sub.nodes[0].text;
        node.children = sub.nodes.slice(1);
      } else node.children = sub.nodes;
      para = null;
      i = j + 1;
      continue;
    }

    const bullet = /^([-*+]|\d+[.)])\s(.*)$/s.exec(body) ?? (/^([-*+])$/.exec(body) ? [body, body, ''] : null);
    if (bullet) {
      const numbered = /\d/.test(bullet[1]);
      let node = lineToNode(bullet[2]);
      if (numbered && node.type === 'text') node.type = 'numbered';
      // "* " task shortcut is NOT applied to markdown bullets
      parentFor(indent).push(node);
      stack.push({ indent, node });
      para = { indent: indent + bullet[1].length + 1, node, bullet: true };
      i++;
      continue;
    }

    // A table written straight after a sentence, without a blank line, is a line of its own (under the bullet it
    // follows). Under a line with an id it's how that line reads, so it stays part of it.
    const table = !!para && !para.node.id && tableStartsAt(lines, i);

    // continuation line of a bullet (soft line break inside a block)
    if (para?.bullet && indent >= para.indent && para.node.type !== 'code' && !table) {
      para.node.text += '\n' + body;
      i++;
      continue;
    }

    const h = /^(#{1,6})\s+(.*)$/.exec(body);
    if (h && indent < 4) {
      const level = h[1].length;
      const node = lineToNode(body);
      if (opts.extractTitle && level === 1 && !title && roots.length === 0 && !stack.length && !frontmatter.title) {
        title = node.text;
        i++;
        continue;
      }
      parentFor(-1, level).push(node);
      stack.push({ indent: -1, node, heading: level });
      para = null;
      i++;
      continue;
    }

    // plain paragraph
    const node = lineToNode(body);
    if (para && !para.bullet && para.node.type === node.type && node.type === 'text' && indent === para.indent && !node.id && !table) {
      para.node.text += '\n' + body;
      i++;
      continue;
    }
    if (node.type === 'quote' && para?.node.type === 'quote') {
      para.node.text += '\n' + node.text;
      i++;
      continue;
    }
    parentFor(indent).push(node);
    stack.push({ indent, node });
    para = { indent, node };
    i++;
  }
  return { frontmatter, title: frontmatter.title ?? title, nodes: roots };
}

export interface ExportOptions {
  ids?: boolean;
  /** document mode: top-level blocks without bullets */
  docMode?: boolean;
  /** every block at every depth as its own unbulleted, unindented paragraph, for pasting where there's no
      outline (an email, a document, a chat message); the hierarchy is dropped */
  flat?: boolean;
}

export function blockLine(b: Pick<Block, 'type' | 'text' | 'status' | 'level' | 'url' | 'lang'>): string {
  switch (b.type) {
    case 'task':
      return `[${flagByStatus(b.status).marker}] ${b.text}`;
    case 'heading':
      return `${'#'.repeat(b.level ?? 1)} ${b.text}`;
    case 'quote':
      return `> ${b.text}`;
    case 'divider':
      return '---';
    case 'image':
      return `![${b.text ?? ''}](${b.url ?? ''})`;
    case 'file':
      return `[${b.text || 'file'}](${b.url ?? ''})`;
    default:
      return b.text ?? '';
  }
}

export interface TreeBlock extends Pick<Block, 'id' | 'type' | 'text' | 'status' | 'level' | 'url' | 'lang' | 'html'> {
  children: TreeBlock[];
}

/** a fence of backticks longer than any run inside `body` so nested fences don't close it early */
function fenceFor(body: string): string {
  let max = 2;
  for (const m of body.matchAll(/`{3,}/g)) if (m[0].length > max) max = m[0].length;
  return '`'.repeat(max + 1);
}

export function treeToMarkdown(nodes: TreeBlock[], opts: ExportOptions = {}, depth = 0): string {
  const out: string[] = [];
  const ind = '  '.repeat(depth);
  let n = 0;
  for (const b of nodes) {
    const idSuffix = opts.ids ? ` ^${b.id}` : '';
    const top = opts.flat || (opts.docMode && depth === 0);
    if (b.type === 'code' || b.type === 'artifact') {
      const body = b.type === 'artifact' ? (b.html ?? '') : (b.text ?? '');
      const fence = fenceFor(body);
      const prefix = top ? '' : ind + '- ';
      const cind = top ? '' : ind + '  ';
      const head = b.type === 'artifact' ? `artifact${b.text ? ' ' + b.text.replace(/\r?\n/g, ' ').trim() : ''}` : (b.lang ?? '');
      out.push(`${prefix}${fence}${head}${idSuffix ? ' ' + idSuffix.trim() : ''}`);
      for (const l of body.split('\n')) out.push(cind + l);
      out.push(cind + fence);
      if (top) out.push('');
    } else if (b.type === 'callout') {
      out.push(`${top ? '' : ind + '- '}::: ${b.lang ?? 'note'}${idSuffix}`);
      if (b.text) out.push((top ? '' : ind + '  ') + b.text);
      if (b.children.length) out.push(treeToMarkdown(b.children, { ...opts, docMode: top }, top ? 0 : depth + 1));
      out.push(`${top ? '' : ind + '  '}:::`);
      if (top) out.push('');
      continue;
    } else {
      const bullet = b.type === 'numbered' ? `${++n}. ` : '- ';
      // A continuation is part of the first line. Its id belongs on the opening line, like a fence.
      const [first, ...rest] = blockLine(b).split('\n');
      out.push((top ? '' : ind + bullet) + first + idSuffix);
      for (const line of rest) out.push(ind + (top ? '' : ' '.repeat(bullet.length)) + line);
      if (top && b.type !== 'heading') out.push('');
    }
    if (b.children.length) out.push(treeToMarkdown(b.children, { ...opts, docMode: false }, top ? 0 : depth + 1));
  }
  return out.join('\n');
}

export function frontmatterBlock(fm: Record<string, unknown>): string {
  const lines = ['---'];
  for (const [k, v] of Object.entries(fm)) {
    if (v === undefined || v === null || v === '') continue;
    const s = Array.isArray(v) ? `[${v.map((x) => JSON.stringify(String(x))).join(', ')}]` : String(v);
    lines.push(`${k}: ${/[:#\n]/.test(s) && !s.startsWith('[') ? JSON.stringify(s) : s}`);
  }
  lines.push('---');
  return lines.join('\n');
}

export { TASK_FLAGS };
