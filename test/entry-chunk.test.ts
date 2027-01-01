// What the app's first download carries: every module src/main.tsx reaches through static imports ends up in
// the entry chunk (or one it preloads). The agent (with the AI SDK and the tool registry), Settings, the
// importers and the rarely opened views are fetched on demand (and while idle, for offline): this walks the
// import graph the way the bundler does and fails if one of them is pulled back in by a static import.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseAst, transformWithOxc } from 'vite';
import { expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');

function resolve(from: string, spec: string): string | null {
  const base = join(dirname(from), spec);
  for (const p of [base, base + '.ts', base + '.tsx', join(base, 'index.ts'), join(base, 'index.tsx')]) if (/\.tsx?$/.test(p) && existsSync(p)) return p;
  return null;
}

/**
 * The modules and packages reached from `entry` by imports that survive bundling, each with the module that
 * first imported it: each file is compiled as the build compiles it (so type-only imports are gone) and only
 * its top-level imports and re-exports are followed, not `import()`.
 */
async function staticGraph(entry: string) {
  const files = new Map<string, string>();
  const packages = new Map<string, string>();
  const visit = async (file: string, by: string) => {
    const name = relative(ROOT, file);
    if (files.has(name)) return;
    files.set(name, by);
    const { code } = await transformWithOxc(readFileSync(file, 'utf8'), file, { jsx: { runtime: 'automatic' } });
    for (const s of parseAst(code).body) {
      if (s.type !== 'ImportDeclaration' && s.type !== 'ExportAllDeclaration' && !(s.type === 'ExportNamedDeclaration' && s.source)) continue;
      const spec = String(s.source!.value);
      if (!spec.startsWith('.')) {
        const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        if (!packages.has(pkg)) packages.set(pkg, name);
      } else {
        const next = resolve(file, spec);
        if (next) await visit(next, name);
      }
    }
  };
  await visit(join(ROOT, entry), '');
  return { files, packages };
}

/** each module or package in `found` that matches, named with what imported it */
const leaks = (found: Map<string, string>, match: (f: string) => boolean) => [...found].filter(([f]) => match(f)).map(([f, by]) => `${f} (imported by ${by})`);

it('keeps the agent, the AI SDK and the tool registry out of the entry chunk', async () => {
  const { files, packages } = await staticGraph('src/main.tsx');
  // the walk does reach the eager UI that uses the agent's state
  for (const f of ['src/ui/Shell.tsx', 'src/ui/PageView.tsx', 'src/ui/AgentConsole.tsx']) expect(files.has(f), f).toBe(true);
  const agent = ['src/ai/agent.ts', 'src/ai/chat-access.ts', 'src/ai/connection.ts', 'shared/tools.ts', 'src/ui/AIPanel.tsx'];
  expect([...leaks(files, (f) => agent.includes(f)), ...leaks(packages, (p) => p.startsWith('@tanstack/ai'))]).toEqual([]);
});

it('keeps Settings, the importers and the rarely opened views out of the entry chunk', async () => {
  const { files, packages } = await staticGraph('src/main.tsx');
  // the walk itself works: the editor and the panels are in it
  expect(files.has('src/ui/Panel.tsx')).toBe(true);
  expect(files.has('src/ui/outliner/Outliner.tsx')).toBe(true);
  const lazy = ['src/ui/Settings.tsx', 'src/ui/AppImport.tsx', 'src/ui/PluginsTab.tsx', 'src/ui/PersonalAgent.tsx', 'src/ui/Connections.tsx', 'src/ui/FilesView.tsx', 'src/ui/TrashView.tsx'];
  expect(leaks(files, (f) => lazy.includes(f) || f.startsWith('shared/import/'))).toEqual([]);
  expect(leaks(packages, (p) => p === '@tanstack/react-form')).toEqual([]);
});

it('fetches the importers only when an import starts, not with Settings', async () => {
  const { files } = await staticGraph('src/ui/Settings.tsx');
  expect(files.has('src/ui/AppImport.tsx')).toBe(true);
  expect(leaks(files, (f) => f.startsWith('shared/import/') && f !== 'shared/import/sources.ts')).toEqual([]);
});
