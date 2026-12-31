// Build one installable tarball that carries this checkout's own source, for a fork or local changes.
// Only cli:install installs it. Neither command publishes it. scripts/package-client.mjs builds the npm package.
import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { cliFiles, releaseSource } from './release-source.mjs';

const install = process.argv[2] === '--install';
if (process.argv.length !== (install ? 3 : 2)) throw new Error('Usage: node scripts/package-cli.mjs [--install]');
const pkg = JSON.parse(readFileSync('cli/package.json', 'utf8'));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(version)) throw new Error('Invalid CLI version.');
const output = resolve('dist/cli');
mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(output, 'package-'));
try {
  const { text, sha256 } = releaseSource();
  const bytes = gzipSync(text, { level: 9 });
  const source = join(output, `sage-source-${version}.json.gz`);
  writeFileSync(source, bytes);
  writeFileSync(join(staging, 'sage-source.json.gz'), bytes);
  copyFileSync('LICENSE', join(staging, 'LICENSE'));
  for (const name of ['README.md', ...cliFiles]) {
    if (!lstatSync(join('cli', name)).isFile()) throw new Error('Unexpected CLI link.');
    copyFileSync(join('cli', name), join(staging, name));
  }
  writeFileSync(join(staging, 'release.json'), JSON.stringify({ version, sha256 }) + '\n');
  writeFileSync(join(staging, 'package.json'), JSON.stringify({ ...pkg, private: true }, null, 2) + '\n');
  const [packed] = JSON.parse(execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts', '--json', '--pack-destination', output], { cwd: staging }));
  for (const filename of ['LICENSE', 'README.md', 'release.json', 'sage-source.json.gz', ...cliFiles]) {
    if (!packed.files.some(f => f.path === filename)) throw new Error('Missing package file: ' + filename);
  }
  console.log(`CLI        ${join(output, packed.filename)}\nSource     ${source}\nSHA-256    ${sha256}`);
  if (install) {
    execFileSync(process.execPath, [process.env.npm_execpath, 'install', '--global', '--ignore-scripts', join(output, packed.filename)], { stdio: 'inherit' });
    console.log('Sage CLI installed. Run sage setup --plan to preview a private installation.');
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
