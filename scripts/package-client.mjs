// Build the npm package. It pins this commit and a digest of its source, which setup and upgrades download
// from the public repository. Never pack the checkout or dist/cli for npm.
// node scripts/package-client.mjs X.Y.Z-preview.N [DESTINATION] [--check-download]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { releaseRoots } from '../cli/release.mjs';
import { cliFiles, releaseSource } from './release-source.mjs';

const args = process.argv.slice(2);
const checkDownload = args.includes('--check-download');
const [version, destination = 'dist/npm-client'] = args.filter(arg => arg !== '--check-download');
const sourceDir = 'cli';
const pkg = JSON.parse(readFileSync(join(sourceDir, 'package.json'), 'utf8'));
assert.equal(pkg.name, '@mattietk/sage');
assert.equal(pkg.repository.url, 'git+https://github.com/MattieTK/sage.git');
assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
assert.match(version ?? '', /^\d+\.\d+\.\d+-preview\.(0|[1-9]\d*)$/, 'Expected X.Y.Z-preview.N');
assert.equal(version.split('-')[0], pkg.version, 'Preview must match cli/package.json');

const git = (...command) => execFileSync('git', command, { encoding: 'utf8' }).trim();
assert.equal(git('status', '--porcelain', '--untracked-files=all', '--', sourceDir, ...releaseRoots), '',
  'Commit your changes first. The package names the commit it was built from.');
const commit = git('rev-parse', 'HEAD');
const { sha256 } = releaseSource();

const files = [...cliFiles, 'release.json'];
const manifest = {
  name: pkg.name, version, description: pkg.description,
  license: pkg.license, homepage: pkg.homepage, repository: pkg.repository,
  type: 'module', bin: pkg.bin, files, engines: pkg.engines,
  optionalDependencies: pkg.optionalDependencies,
  publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
};
const temp = mkdtempSync(join(tmpdir(), 'sage-client-'));
try {
  const cwd = join(temp, 'package');
  mkdirSync(cwd);
  for (const file of [...cliFiles, 'README.md', 'LICENSE']) {
    const source = file === 'LICENSE' ? file : join(sourceDir, file);
    assert(lstatSync(source).isFile(), 'Expected a regular file at ' + source);
    copyFileSync(source, join(cwd, file));
    if (file.endsWith('.mjs')) execFileSync(process.execPath, ['--check', file], { cwd });
  }
  writeFileSync(join(cwd, 'release.json'), JSON.stringify({ version, sha256, commit }) + '\n');
  writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', temp], { cwd }));
  assert.deepEqual(pack.files.map(f => f.path).sort(), [...files, 'LICENSE', 'README.md', 'package.json'].sort());

  // Try the package the way someone would after installing it, without Cloudflare or a saved profile.
  const archive = join(temp, pack.filename);
  const install = join(temp, 'test');
  mkdirSync(install);
  execFileSync('npm', ['install', '--offline', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund', archive], { cwd: install });
  const env = { HOME: install, USERPROFILE: install, PATH: process.env.PATH };
  const run = (...command) => execFileSync(join(install, 'node_modules', '.bin', 'sage'), command, { cwd: install, env, encoding: 'utf8' }).trim();
  assert.equal(run('--version'), version);
  assert.match(run('guide'), /@mattietk\/sage@preview/);
  assert.match(run('help'), /setup \[--plan\]/);
  const plan = JSON.parse(run('setup', '--plan', '--json'));
  assert.equal(plan.release, version);
  assert.equal(plan.mode, 'Offline plan · no changes');
  assert.equal(existsSync(plan.directory), false, 'Offline setup created an operator directory');
  if (checkDownload) {
    execFileSync(process.execPath, ['--input-type=module', '-e',
      "import { extractRelease } from './release.mjs'; await extractRelease(process.argv[1]);", join(temp, 'app')],
    { cwd: join(install, 'node_modules', '@mattietk', 'sage'), env, stdio: 'inherit' });
    console.log('Downloaded and verified the source at ' + commit);
  }
  mkdirSync(destination, { recursive: true });
  const output = resolve(destination, pack.filename);
  copyFileSync(archive, output);
  console.log(output, pack.integrity);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
