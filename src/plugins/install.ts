// Installing a plugin from an address: a GitHub repository or folder, a `thymer-plugin.json` manifest
// (Thymer's format: id, name, author, version, type, files), or a `plugin.json` with a `plugin.js` beside it.
// Nothing fetched is run: the code is saved switched off, for the person to read first.
import type { Plugin } from '../../shared/types';

export interface FoundPlugin {
  name: string;
  author: string | null;
  description: string | null;
  version: string | null;
  icon: string | null;
  /** 'collection' plugins belong in a collection's Code tab, not among the workspace's plugins */
  type: 'global' | 'collection';
  code: string;
  css: string | null;
  config: Record<string, unknown>;
  /** where it came from, kept on the plugin so it can be checked for a newer version */
  source: string;
}

/** as Thymer limits them */
const MAX = { total: 5 * 1024 * 1024, manifest: 256 * 1024, part: 1024 * 1024 };

/**
 * The addresses a manifest might be at, for what was typed or pasted: GitHub pages become raw files, and a
 * repository or a folder is tried for `thymer-plugin.json`, then `plugin.json`.
 */
export function manifestCandidates(input: string): string[] {
  const url = input.trim().replace(/[#?].*$/, '');
  if (!/^https:\/\//i.test(url)) throw new Error('Use an https:// address.');
  const gh = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/(tree|blob)\/([^/]+)(\/.*)?)?\/?$/.exec(url);
  let base = url;
  if (gh) {
    const [, user, repo, kind, ref, path = ''] = gh;
    base = `https://raw.githubusercontent.com/${user}/${repo}/${kind ? ref : 'HEAD'}${path.replace(/\/$/, '')}`;
  }
  if (/\.json$/i.test(base)) return [base];
  const dir = base.replace(/\/$/, '');
  return [`${dir}/thymer-plugin.json`, `${dir}/plugin.json`];
}

/**
 * A manifest and its files are chosen by whoever wrote them, and what comes back is saved where the whole workspace
 * can read it. So they're fetched without this person's session, and never from Sage's own address.
 */
async function get(url: string): Promise<Response> {
  const own = (u: string) => new URL(u, location.href).origin === location.origin;
  if (own(url)) throw new Error('A plugin can’t be loaded from Sage’s own address.');
  const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (r.url && own(r.url)) throw new Error('A plugin can’t be loaded from Sage’s own address.');
  return r;
}

async function text(url: string, limit: number, what: string): Promise<string> {
  const r = await get(url);
  if (!r.ok) throw new Error(`${what} couldn’t be fetched (${r.status}).`);
  const t = await r.text();
  if (t.length > limit) throw new Error(`${what} is larger than Sage accepts.`);
  return t;
}

const resolve = (path: string, manifestUrl: string) => (/^https:\/\//i.test(path) ? path : new URL(path, manifestUrl).href);

export async function findPlugin(input: string): Promise<FoundPlugin> {
  const candidates = manifestCandidates(input);
  let manifestUrl = '';
  let raw = '';
  for (const c of candidates) {
    const r = await get(c).catch(() => null);
    if (!r?.ok) continue;
    raw = await r.text();
    manifestUrl = c;
    break;
  }
  if (!manifestUrl) throw new Error('No thymer-plugin.json or plugin.json was found there.');
  if (raw.length > MAX.manifest) throw new Error('The manifest is larger than Sage accepts.');
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(raw);
  } catch {
    throw new Error('The manifest isn’t valid JSON.');
  }
  // a manifest names its files; a bare plugin.json is the configuration itself, with plugin.js beside it
  const files = (manifest.files && typeof manifest.files === 'object' ? manifest.files : null) as { config?: string; js?: string; css?: string } | null;
  const config = files?.config ? (JSON.parse(await text(resolve(files.config, manifestUrl), MAX.part, 'The plugin’s configuration')) as Record<string, unknown>) : files ? {} : manifest;
  const code = await text(resolve(files?.js ?? 'plugin.js', manifestUrl), MAX.total, 'The plugin’s code');
  let css: string | null = null;
  if (files?.css) css = await text(resolve(files.css, manifestUrl), MAX.part, 'The plugin’s CSS');
  else if (!files) css = await text(resolve('plugin.css', manifestUrl), MAX.part, 'The plugin’s CSS').catch(() => null);
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const type = manifest.type === 'collection' || (!manifest.type && Array.isArray(config.fields) && config.fields.length > 0) ? 'collection' : 'global';
  const icon = str(config.icon);
  return {
    name: str(manifest.name) ?? str(config.name) ?? 'Plugin',
    author: str(manifest.author),
    description: str(manifest.description) ?? str(config.description),
    version: str(manifest.version),
    icon: icon ? (icon.startsWith('ti-') ? icon : 'ti-' + icon) : null,
    type,
    code,
    css,
    config,
    source: input.trim(),
  };
}

/** what a found plugin is saved as */
export const asPlugin = (f: FoundPlugin): Partial<Plugin> & { name: string; code: string } => ({
  name: f.name,
  description: f.description,
  icon: f.icon ?? undefined,
  code: f.code,
  css: f.css,
  config: f.config,
  source: f.source,
  version: f.version,
});
