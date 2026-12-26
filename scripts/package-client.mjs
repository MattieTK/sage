// Only the workspace client may go to npm. Never pack the checkout or dist/cli.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [version, destination = 'dist/npm-client'] = process.argv.slice(2);
const sourceDir = 'cli';
const pkg = JSON.parse(readFileSync(join(sourceDir, 'package.json'), 'utf8'));
assert.equal(pkg.name, '@mattietk/sage');
assert.equal(pkg.repository.url, 'git+https://github.com/MattieTK/sage.git');
assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
assert.match(version ?? '', /^\d+\.\d+\.\d+-preview\.(0|[1-9]\d*)$/, 'Expected X.Y.Z-preview.N');
assert.equal(version.split('-')[0], pkg.version, 'Preview must match cli/package.json');

const files = ['client.mjs', 'listen.mjs', 'mirror.mjs', 'profiles.mjs', 'sage.mjs'];
const manifest = {
  name: pkg.name, version, description: 'Sage CLI preview for connecting to an existing Sage workspace',
  license: pkg.license, homepage: pkg.homepage, repository: pkg.repository,
  type: 'module', bin: { sage: 'sage.mjs' }, files, engines: pkg.engines,
  optionalDependencies: pkg.optionalDependencies,
  publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
};
const temp = mkdtempSync(join(tmpdir(), 'sage-client-'));
try {
  const cwd = join(temp, 'package');
  mkdirSync(cwd);
  for (const file of [...files, 'LICENSE']) {
    const source = file === 'LICENSE' ? file : join(sourceDir, file);
    assert(lstatSync(source).isFile(), 'Expected a regular file at ' + source);
    copyFileSync(source, join(cwd, file));
    if (file.endsWith('.mjs')) execFileSync(process.execPath, ['--check', file], { cwd });
  }
  const guide = readFileSync(join(sourceDir, 'README.md'), 'utf8');
  const start = guide.indexOf('Run `sage` in a terminal');
  const end = guide.indexOf('\n## Cloudflare\n');
  assert(start > 0 && end > start, 'Review CLI guide boundaries before publishing');
  writeFileSync(join(cwd, 'README.md'), [
    '# Sage CLI preview',
    'Connect to hosted Sage or an existing self-hosted workspace. Cloudflare setup and upgrades require the full installer.',
    'Use Node.js 22.18+ on the 22.x line or Node.js 24+ and npm.',
    '```sh\nnpm install --global @mattietk/sage@preview\nsage connect\n```',
    guide.slice(start, end),
  ].join('\n\n'));
  writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', temp], { cwd }));
  assert.deepEqual(pack.files.map(f => f.path).sort(), [...files, 'LICENSE', 'README.md', 'package.json'].sort());
  const archive = join(temp, pack.filename);
  const install = join(temp, 'test');
  mkdirSync(install);
  execFileSync('npm', ['install', '--offline', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund', archive], { cwd: install });
  const sage = join(install, 'node_modules', '.bin', 'sage');
  const run = arg => execFileSync(sage, [arg], { cwd: install, encoding: 'utf8' }).trim();
  assert.equal(run('--version'), version);
  assert.match(run('guide'), /@mattietk\/sage@preview/);
  assert.doesNotMatch(run('help'), /Cloudflare|setup|upgrade|doctor/);
  for (const command of ['setup', 'upgrade', 'doctor']) {
    const result = spawnSync(sage, [command], { cwd: install, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /existing Sage workspaces only/);
  }
  mkdirSync(destination, { recursive: true });
  const output = resolve(destination, pack.filename);
  copyFileSync(archive, output);
  console.log(output, pack.integrity);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
