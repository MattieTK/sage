// The npm package includes the application source and its pinned digest. The checkout uses npm run setup.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';

const manifest = new URL('./release.json', import.meta.url);
export function releaseVersion() {
  return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
}

export function releaseDigest() {
  if (!existsSync(manifest)) throw new Error('Run npm run cli:pack and install the resulting tarball before provisioning. See docs/cli.md.');
  const { version, sha256 } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (version !== releaseVersion() || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Invalid Sage release manifest.');
  return sha256;
}

const maxSize = 16 * 1024 * 1024;
export function unpackRelease(directory, bytes, digest) {
  if (bytes.length > maxSize || createHash('sha256').update(bytes).digest('hex') !== digest)
    throw new Error('Sage release integrity check failed. No files installed.');
  const files = JSON.parse(gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8'));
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

export function extractRelease(directory) {
  const digest = releaseDigest();
  const source = process.env.SAGE_RELEASE_FILE || new URL('./sage-source.json.gz', import.meta.url);
  if (!existsSync(source)) throw new Error('Sage source is missing. Reinstall the CLI or check SAGE_RELEASE_FILE.');
  unpackRelease(directory, readFileSync(source), digest);
}

export async function prepareRelease(directory) {
  extractRelease(directory);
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
