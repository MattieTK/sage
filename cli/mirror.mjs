// A mirror is a snapshot. Never overlay unsent edits with a new download.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const marker = '.sage-mirror.json';
const save = (file, text) => writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
const targetOf = ({ origin, userId, workspaceId }) => {
  if (![origin, userId, workspaceId].every(x => typeof x === 'string' && x)) throw new Error('Missing mirror identity.');
  return JSON.stringify([origin, userId, workspaceId]);
};

function uniqueName(value, names) {
  // A title or collection name is always a single leaf, including on Windows.
  let base = [...String(value ?? '').normalize('NFC')].slice(0, 55).join('')
    .replace(/[\x00-\x1f\\/:*?"<>|]/g, '_').trim().replace(/[. ]+$/, '') || 'Untitled';
  if (/^(?:\.|(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$))/i.test(base)) base = '_' + base;
  let name = base;
  for (let n = 2; names.has(name.toLowerCase()); n++) name = base + ' (' + n + ')';
  names.add(name.toLowerCase());
  return name;
}

function checkPath(file) {
  for (let dir = resolve(file); dir !== dirname(dir); dir = dirname(dir)) {
    // /tmp and /var are OS aliases for /private on macOS.
    if (process.platform === 'darwin' && ['/tmp', '/var'].includes(dir)) break;
    const info = lstatSync(dir, { throwIfNoEntry: false });
    if (info?.isSymbolicLink() || (info?.isFile() && info.nlink !== 1))
      throw new Error('Refusing linked path: ' + dir);
  }
}

function format(page, target) {
  if (!page.id || !page.revision || typeof page.markdown !== 'string') throw new Error('Incomplete Sage page.');
  const fields = { 'sage-target': JSON.parse(target), id: page.id, 'sage-revision': page.revision,
    title: page.title, properties: page.properties ?? {} };
  return ['---', ...Object.entries(fields).map(([k, v]) => k + ': ' + JSON.stringify(v)), '---', page.markdown, ''].join('\n');
}

async function mirror(dir, target, tool) {
  checkPath(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (readdirSync(dir).length) throw new Error('Mirror into a new or empty directory to preserve your local edits.');
  const collections = new Map();
  const names = new Set();
  let count = 0;
  for (const collection of await tool('list_collections')) {
    const folder = uniqueName(collection.name, names);
    collections.set(folder, collection.id);
    const path = join(dir, folder);
    mkdirSync(path, { mode: 0o700 });
    const list = await tool('list_pages', { collection: collection.id, limit: 100000 });
    if (list.total > list.pages.length) throw new Error('Incomplete page list. This collection is too large to mirror.');
    const titles = new Set();
    for (const entry of list.pages) {
      const page = await tool('get_page', { page: entry.id, backlinks: false });
      save(join(path, uniqueName(page.title, titles) + '.md'), format(page, target));
      count++;
    }
  }
  // An interrupted download has no marker and cannot be pushed.
  save(join(dir, marker), JSON.stringify({ target: JSON.parse(target), collections: Object.fromEntries(collections) }, null, 2) + '\n');
  return { message: 'Mirrored ' + count + ' pages to ' + dir, count, directory: dir };
}

function walk(file) {
  checkPath(file);
  if (lstatSync(file).isDirectory())
    return readdirSync(file).filter(n => !n.startsWith('.')).flatMap(n => walk(join(file, n)));
  return file.endsWith('.md') && lstatSync(file).isFile() ? [file] : [];
}

function readEdit(file, target) {
  const manifest = join(dirname(dirname(file)), marker);
  checkPath(manifest);
  if (!existsSync(manifest)) throw new Error('Push files from a new Sage mirror. Merge older edits into that copy first.');
  const meta = JSON.parse(readFileSync(manifest, 'utf8'));
  const folder = basename(dirname(file));
  if (JSON.stringify(meta.target) !== target || !Object.hasOwn(meta.collections, folder))
    throw new Error('Mirror belongs to another account, instance, workspace or collection.');
  const original = readFileSync(file, 'utf8');
  const src = original.replaceAll('\r\n', '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(src);
  if (!match && src.startsWith('---')) throw new Error('Invalid front matter in ' + file);
  const header = Object.create(null);
  for (const line of match ? match[1].split('\n') : []) {
    const field = /^(sage-target|id|sage-revision|title|properties): (.+)$/.exec(line);
    if (!field || Object.hasOwn(header, field[1])) throw new Error('Invalid mirror field in ' + file);
    header[field[1]] = JSON.parse(field[2]);
  }
  if ('id' in header || 'sage-revision' in header || 'sage-target' in header) {
    if (JSON.stringify(header['sage-target']) !== target || typeof header.id !== 'string' || !header.id || !header['sage-revision'])
      throw new Error('Missing or mismatched mirror identity or revision in ' + file);
  }
  if (header.title !== undefined && typeof header.title !== 'string') throw new Error('Invalid title in ' + file);
  const properties = header.properties ?? {};
  if (typeof properties !== 'object' || Array.isArray(properties)) throw new Error('Invalid properties in ' + file);
  return { file, original, header, properties, collection: meta.collections[folder], markdown: match ? match[2].replace(/\n$/, '') : src };
}

async function push(edit, target, tool) {
  const { file, original, header, properties, collection, markdown } = edit;
  const read = page => tool('get_page', { page, backlinks: false });
  let saved;
  if (header.id) {
    const current = await read(header.id);
    if (current.id !== header.id || current.revision !== header['sage-revision']) throw new Error('Stale page revision. Merge the latest edits before pushing ' + file);
    const changes = Object.fromEntries(Object.entries(properties).filter(([key, value]) =>
      JSON.stringify(value) !== JSON.stringify(current.properties?.[key])));
    const rename = header.title !== undefined && header.title !== current.title;
    const replace = markdown !== current.markdown;
    if (!replace && !rename && !Object.keys(changes).length) return 'unchanged';
    let revision = current.revision;
    if (replace) {
      const result = await tool('replace_page_content', { page: current.id, revision, markdown });
      if (!result.revision) throw new Error('No revision after replacing content. Review ' + file);
      revision = result.revision;
    }
    saved = rename || Object.keys(changes).length
      ? await tool('update_page', { page: current.id, revision, ...(rename && { title: header.title }), properties: changes })
      : { id: current.id, revision };
  } else {
    saved = await tool('create_page', { title: header.title ?? basename(file, '.md'), collection, properties, markdown });
  }
  // Refresh server-assigned block IDs so another push preserves comments and history.
  const page = await read(saved.id);
  checkPath(file);
  if (!saved.revision || saved.revision !== page.revision || page.id !== saved.id || readFileSync(file, 'utf8') !== original)
    throw new Error('Saved remotely but the local or server copy changed. Review before retrying ' + file);
  const tmp = join(dirname(file), '.' + randomUUID());
  save(tmp, format(page, target));
  try { renameSync(tmp, file); } catch (error) { unlinkSync(tmp); throw error; }
  return header.id ? 'updated' : 'created';
}

export async function runMirror(command, args, { tool, ...identity }) {
  const target = targetOf(identity);
  if (command === 'mirror') {
    if (args.length > 1) throw new Error('Usage: sage mirror [directory]');
    return mirror(resolve(args[0] || './sage-mirror'), target, tool);
  }
  const files = [...new Set(args.flatMap(arg => walk(resolve(arg))))];
  if (!files.length) throw new Error('Supply a Markdown file or mirror directory.');
  // Validate every path and target before sending any file to the server.
  const edits = files.map(file => readEdit(file, target));
  const counts = { created: 0, updated: 0, unchanged: 0 };
  for (const edit of edits) counts[await push(edit, target, tool)]++;
  return { ...counts, message: counts.created + ' created, ' + counts.updated + ' updated, ' + counts.unchanged + ' unchanged' };
}
