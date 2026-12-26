// Exercise the tarball a user would receive, without logging in or provisioning.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import cli from '../cli/package.json' with { type: 'json' };

const file = resolve(`dist/cli/mattietk-sage-${cli.version}.tgz`);
const dir = mkdtempSync(join(tmpdir(), 'sage-verify-'));
try {
  execFileSync('npm', ['install', '--prefix', dir, '--ignore-scripts', '--no-fund', '--no-audit', '--offline', '--omit=optional', file], { stdio: 'inherit' });
  const root = join(dir, 'node_modules', '@mattietk', 'sage');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@mattietk/sage');
  assert.equal(pkg.version, cli.version);
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, 'MIT');
  assert.deepEqual(pkg.bin, { sage: 'sage.mjs' });
  const env = { HOME: dir, USERPROFILE: dir, PATH: process.env.PATH };
  const run = (...args) => execFileSync(process.execPath, [join(dir, 'node_modules', '.bin', 'sage'), ...args], { cwd: dir, env, encoding: 'utf8' });
  assert.ok(run('help').includes('Sage ' + cli.version));
  assert.match(run('guide'), /Sage CLI/);
  const plan = JSON.parse(run('setup', '--plan', '--json'));
  assert.equal(plan.release, cli.version);
  assert.equal(plan.mode, 'Offline plan · no changes');
  assert.match(plan.signIn, /Private/);
  assert.equal(existsSync(plan.directory), false, 'Offline setup created an operator directory');

  // Use the installed extractor and its manifest, without inheriting a local
  // SAGE_RELEASE_FILE override or running anything from the extracted app.
  const release = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8'));
  assert.equal(release.version, cli.version);
  const source = readFileSync(`dist/cli/sage-source-${cli.version}.json.gz`);
  assert.ok(source.equals(readFileSync(join(root, 'sage-source.json.gz'))), 'Standalone and bundled archives differ');
  const app = join(dir, 'app');
  execFileSync(process.execPath, ['--input-type=module', '-e',
    "import { extractRelease } from './release.mjs'; extractRelease(process.argv[1]);", app], { cwd: root, env });
  assert(!existsSync(join(app, 'src/home/valley.webp')), 'Unexpected hosted artwork');
  for (const path of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'package.json', 'package-lock.json', 'tsconfig.json',
    'cloudflare.config.ts', 'config/instance.ts', 'scripts/instance.ts', 'scripts/sw.js', 'vite.config.ts', 'index.html', 'demo.html']) {
    assert.ok(readFileSync(join(app, path)).equals(readFileSync(path)), 'Release differs at ' + path);
  }
  for (const path of ['src', 'worker', 'shared', 'skills', 'migrations', 'public']) {
    for (const entry of readdirSync(path, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      const name = join(entry.parentPath, entry.name);
      if (name === join('src', 'home', 'valley.webp')) continue;
      assert.ok(readFileSync(join(app, name)).equals(readFileSync(name)), 'Release differs at ' + name);
    }
  }
  console.log(`Verified ${pkg.name}@${pkg.version} including the bundled Sage release.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
