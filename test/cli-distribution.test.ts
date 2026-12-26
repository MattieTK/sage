import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

// The CLI runs directly in Node, independently of the web application.
const cli = (name: string) => import('../cli/' + name + '.mjs');
const { unpackRelease } = await cli('release');
const { runMirror } = await cli('mirror');
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sage-distribution-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('verifies the pinned source digest and paths before any extraction', () => {
  const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const archive = (extra: string) => gzipSync(JSON.stringify({
    'package-lock.json': 'e30=', 'cloudflare.config.ts': 'eA==', [extra]: 'dGVzdA==',
  }));
  const output = join(dir, 'release');
  const good = archive('src/main.tsx');
  expect(() => unpackRelease(output, good, 'f'.repeat(64))).toThrow(/integrity/);
  for (const path of ['../outside', '/absolute', 'src/../file', 'src\\link', '.npmrc', 'D:/etc']) {
    const bad = archive(path);
    expect(() => unpackRelease(output, bad, digest(bad))).toThrow(/path/);
  }
  expect(existsSync(output)).toBe(false);
  unpackRelease(output, good, digest(good));
  expect(readFileSync(join(output, 'src/main.tsx'), 'utf8')).toBe('test');
  expect(() => unpackRelease(output, good, digest(good))).toThrow(/empty/);
});

it('loads the application next to the CLI without a GitHub download and rejects a changed archive', () => {
  const archive = gzipSync(JSON.stringify({ 'package-lock.json': 'e30=', 'cloudflare.config.ts': 'eA==' }));
  const sha256 = createHash('sha256').update(archive).digest('hex');
  const source = join(dir, 'sage-source.json.gz');
  copyFileSync('cli/release.mjs', join(dir, 'release.mjs'));
  writeFileSync(join(dir, 'release.json'), JSON.stringify({ version: '1.0.0', sha256 }));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }));
  const extract = (env = {}) => spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {extractRelease} from './release.mjs';
    globalThis.fetch = () => { throw Error('unexpected network request'); };
    extractRelease('application');
  `], { cwd: dir, encoding: 'utf8', env: { HOME: dir, ...env } });
  expect(extract().stderr).toContain('Sage source is missing');
  writeFileSync(source, archive);
  expect(extract({ SAGE_RELEASE_FILE: 'release.json' }).stderr).toContain('integrity');
  expect(extract().status).toBe(0);
  expect(readFileSync(join(dir, 'application/cloudflare.config.ts'), 'utf8')).toBe('x');
  rmSync(join(dir, 'application'), { recursive: true });
  writeFileSync(source, 'unexpected content');
  expect(extract().stderr).toContain('integrity');
  expect(existsSync(join(dir, 'application'))).toBe(false);
});

function fixture() {
  const pages = [
    { id: '1', title: 'Log', markdown: '- First ^abc', revision: 'r1', properties: { 'title': 'A\nB' } },
    { id: '2', title: 'LOG', markdown: '- Second ^def', revision: 'r2' },
    { id: '3', title: '../outside', markdown: '- Third', revision: 'r3' },
  ];
  const tool = vi.fn(async (name: string, args: Record<string, string>) => {
    switch (name) {
      case 'list_collections': return [{ id: 'notes', name: '..' }];
      case 'list_pages': return { pages, total: 3 };
      case 'get_page': return pages.find(p => p.id === args.page);
      case 'replace_page_content':
        expect(args.revision).toBe('r1');
        pages[0].revision = 'updated';
        pages[0].markdown = args.markdown;
        return { revision: 'updated' };
      default: throw Error('Unexpected tool ' + name);
    }
  });
  return { pages, connection: { tool, userId: 'u1', workspaceId: 'w1', origin: 'https://notes.example.org' } };
}

it('mirrors duplicate, unsafe and colliding names without dropping pages or overwriting edits', async () => {
  const { connection, pages } = fixture();
  const folder = join(dir, 'Untitled');
  await runMirror('mirror', [dir], connection);
  expect(readdirSync(folder)).toHaveLength(3);
  const file = join(folder, 'Log.md');
  const src = readFileSync(file, 'utf8');
  expect(src).toContain('A\\nB');
  writeFileSync(file, src.replace('First', 'Edited'));
  await expect(runMirror('mirror', [dir], connection)).rejects.toThrow(/empty/);
  await expect(runMirror('push', [dir], connection)).resolves.toMatchObject({ unchanged: 2, updated: 1 });
  expect(pages[0].markdown).toBe('- Edited ^abc');
  expect(readFileSync(file, 'utf8')).toContain('sage-revision: "updated"');
  pages[0].revision = 'another';
  await expect(runMirror('push', [file], connection)).rejects.toThrow(/Stale/);
});

it('stops wrong-target and linked pushes before sending Markdown', async () => {
  const { connection } = fixture();
  await runMirror('mirror', [dir], connection);
  connection.tool.mockClear();
  for (const patch of [{ workspaceId: 'w2' }, { userId: 'u2' }, { origin: 'https://other.example.org' }])
    await expect(runMirror('push', [dir], { ...connection, ...patch })).rejects.toThrow(/another/);
  const sub = join(dir, 'sub');
  mkdirSync(sub);
  symlinkSync(dir, join(sub, 'loop'), 'dir');
  await expect(runMirror('push', [dir], connection)).rejects.toThrow(/linked/);
  expect(connection.tool).not.toHaveBeenCalled();
});
