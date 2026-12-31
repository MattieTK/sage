// Every CLI pins the exact application source it installs. The npm package names a public commit and
// downloads it when needed. A CLI built from a checkout carries that checkout's source instead.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';

const manifest = new URL('./release.json', import.meta.url);
const limits = { archive: 64 * 1024 * 1024, source: 128 * 1024 * 1024 };

export const releaseRoots = [
  'src', 'worker', 'shared', 'skills', 'migrations', 'public', 'config/instance.ts',
  'LICENSE', 'THIRD_PARTY_NOTICES.md', 'package.json', 'package-lock.json', 'tsconfig.json', 'cloudflare.config.ts', 'vite.config.ts',
  'scripts/instance.ts', 'scripts/sw.js', 'index.html', 'demo.html',
];
// Hosted artwork isn't part of an installation.
export const inRelease = path => path !== 'src/home/valley.webp' &&
  releaseRoots.some(root => path === root || path.startsWith(root + '/'));

export function releaseVersion() {
  return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
}

function readManifest() {
  if (!existsSync(manifest)) throw new Error('Run npm run cli:pack and install the resulting tarball before provisioning. See docs/cli.md.');
  const { version, sha256, commit } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (version !== releaseVersion() || !/^[a-f0-9]{64}$/.test(sha256) || (commit !== undefined && !/^[a-f0-9]{40}$/.test(commit)))
    throw new Error('Invalid Sage release manifest.');
  return { sha256, commit };
}
export const releaseDigest = () => readManifest().sha256;

// Hash the files, not their compression, so a download and a local build of the same source match.
export function serializeRelease(files) {
  const text = JSON.stringify(Object.fromEntries([...files].sort(([a], [b]) => a < b ? -1 : 1)
    .map(([path, body]) => [path, body.toString('base64')])));
  return { text, sha256: createHash('sha256').update(text).digest('hex') };
}

export function unpackRelease(directory, text, digest) {
  if (createHash('sha256').update(text).digest('hex') !== digest)
    throw new Error('Sage release integrity check failed. No files installed.');
  const files = JSON.parse(text);
  if (!Object.hasOwn(files, 'package-lock.json') || !Object.hasOwn(files, 'cloudflare.config.ts'))
    throw new Error('Incomplete Sage release.');
  // The archive contains only plain files, with no link or file mode semantics.
  for (const name of Object.keys(files)) {
    if (!name.split('/').every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)) || typeof files[name] !== 'string')
      throw new Error('Invalid Sage release path.');
  }
  if (!existsSync(directory)) mkdirSync(directory, { mode: 0o700 });
  if (!lstatSync(directory).isDirectory() || readdirSync(directory).length)
    throw new Error('Use a fresh, empty release directory.');
  for (const [name, body] of Object.entries(files)) {
    const path = join(directory, name);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, Buffer.from(body, 'base64'), { mode: 0o600, flag: 'wx' });
  }
}

const gunzip = bytes => {
  try { return gunzipSync(bytes, { maxOutputLength: limits.source }); }
  catch { throw new Error('Sage release integrity check failed. No files installed.'); }
};

// Regular files from a git archive, without its top folder. Anything misread here fails the digest check.
export function readArchive(bytes) {
  const tar = gunzip(bytes);
  const files = new Map();
  let longPath;
  for (let at = 0; at + 512 <= tar.length;) {
    const field = (start, length) => tar.toString('utf8', at + start, at + start + length).split('\0')[0];
    const [name, type, prefix] = [field(0, 100), field(156, 1), field(345, 155)];
    if (!name) break;
    const size = parseInt(field(124, 12), 8) || 0;
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') longPath = /^\d+ path=(.*)$/m.exec(body.toString('utf8'))?.[1];
    else {
      const path = (longPath ?? (prefix ? prefix + '/' : '') + name).split('/').slice(1).join('/');
      if ((type === '0' || type === '') && inRelease(path)) files.set(path, body);
      if (type !== 'g') longPath = undefined;
    }
  }
  return files;
}

async function download(commit) {
  const url = 'https://codeload.github.com/MattieTK/sage/tar.gz/' + commit;
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw Error();
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > limits.archive) throw Error();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch {
    throw new Error('Could not download the Sage source from ' + url + '. Check your connection and retry. Nothing was changed.');
  }
}

export async function extractRelease(directory) {
  const { sha256, commit } = readManifest();
  const source = process.env.SAGE_RELEASE_FILE || new URL('./sage-source.json.gz', import.meta.url);
  let text;
  if (existsSync(source)) text = gunzip(readFileSync(source)).toString('utf8');
  else if (commit && !process.env.SAGE_RELEASE_FILE) text = serializeRelease(readArchive(await download(commit))).text;
  else throw new Error('Sage source is missing. Reinstall the CLI or check SAGE_RELEASE_FILE.');
  unpackRelease(directory, text, sha256);
}

export async function prepareRelease(directory) {
  await extractRelease(directory);
  const windows = process.platform === 'win32';
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(SAGE_|CLOUDFLARE_|CF_|NODE_OPTIONS$|npm_config_(prefix|workspace|global|omit|production|dry_run)$)/i.test(key)) delete env[key];
  }
  const result = spawnSync(windows ? 'npm.cmd' : 'npm', ['ci', '--include=dev', '--ignore-scripts', '--no-fund', '--no-audit'], {
    cwd: directory, env, shell: windows, stdio: ['ignore', 2, 2],
  });
  if (result.status !== 0) throw new Error('Sage dependency installation failed. Check npm access and retry.');
}
