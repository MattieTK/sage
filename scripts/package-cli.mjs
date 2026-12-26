// Build one installable npm tarball with a matching source archive for inspection.
// The root app remains private. Only cli:install installs the tarball. Neither command publishes it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const install = process.argv[2] === '--install';
if (process.argv.length !== (install ? 3 : 2)) throw new Error('Usage: node scripts/package-cli.mjs [--install]');
const pkg = JSON.parse(readFileSync('cli/package.json', 'utf8'));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(version)) throw new Error('Invalid CLI version.');
const output = resolve('dist/cli');
mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(output, 'package-'));
try {
  const files = {};
  function add(path) {
    if (path === 'src/home/valley.webp') return; // Hosted artwork isn't part of the installer.
    const info = lstatSync(path);
    if (info.isDirectory()) {
      for (const child of readdirSync(path).sort()) add(path + '/' + child);
    } else {
      if (!info.isFile() || path !== 'LICENSE' && !/\.(?:tsx?|css|html|svg|webmanifest|sql|webp|md|json|js)$/.test(path) ||
          !path.split('/').every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)))
        throw new Error('Unexpected application file: ' + path);
      files[path] = readFileSync(path).toString('base64');
    }
  }
  for (const path of [
    'src', 'worker', 'shared', 'skills', 'migrations', 'public', 'config/instance.ts',
    'LICENSE', 'THIRD_PARTY_NOTICES.md', 'package.json', 'package-lock.json', 'tsconfig.json', 'cloudflare.config.ts', 'vite.config.ts',
    'scripts/instance.ts', 'scripts/sw.js', 'index.html', 'demo.html',
  ]) add(path);
  const bytes = gzipSync(JSON.stringify(files), { level: 9 });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const source = join(output, `sage-source-${version}.json.gz`);
  writeFileSync(source, bytes);
  writeFileSync(join(staging, 'sage-source.json.gz'), bytes);
  copyFileSync('LICENSE', join(staging, 'LICENSE'));
  const cliFiles = ['README.md', 'installer.mjs', 'installer-cf.mjs', 'installer-wizard.mjs',
    'access.mjs', 'installer-secrets.mjs', 'secret-bridge.mjs', 'verify-install.mjs', 'client.mjs', 'profiles.mjs',
    'release.mjs', 'sage.mjs', 'listen.mjs', 'mirror.mjs'];
  for (const name of cliFiles) {
    if (!lstatSync(join('cli', name)).isFile()) throw new Error('Unexpected CLI link.');
    copyFileSync(join('cli', name), join(staging, name));
  }
  writeFileSync(join(staging, 'release.json'), JSON.stringify({ version, sha256 }) + '\n');
  writeFileSync(join(staging, 'package.json'), JSON.stringify({ ...pkg, private: true }, null, 2) + '\n');
  const [packed] = JSON.parse(execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts', '--json', '--pack-destination', output], { cwd: staging }));
  for (const filename of ['LICENSE', 'release.json', 'sage-source.json.gz', ...cliFiles]) {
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
