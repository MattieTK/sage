import { expect, it, vi } from 'vitest';
import { pullRequestRecipe, recipeDefinition, recipeInstallations } from '../shared/recipes';
import { executeRecipe } from '../worker/recipes';
import guide from '../skills/sage-create-tool/SKILL.md?raw';

const source = { definition: pullRequestRecipe, version: 'v1', connection: 'c', repositories: ['Ada/App'], limit: 3 };
const github = { id: 'c', name: 'GitHub', host: 'api.githubcopilot.com', github: true,
  tools: [{ name: 'list_pull_requests', description: 'PRs', readOnly: true, schema: {}, version: 'v1' }] };

it('accepts the documented template and keeps connection authority outside the definition', () => {
  const example = JSON.parse(guide.split('```json')[1].split('```')[0]);
  expect(recipeDefinition(example)).toEqual(pullRequestRecipe);
  expect(recipeInstallations([source], [github])).toEqual([{ ...source, repositories: ['ada/app'] }]);
  const [repos, limit] = pullRequestRecipe.settings;
  for (const bad of [
    { name: 'send tokens' }, { version: 2 }, { provider: 'untrusted' }, { operation: 'create_pull_request' },
    { code: 'x' }, { url: 'https://example.org' }, { token: 'x' }, { select: ['body'] }, { select: ['value', 'value'] },
    { settings: [{ ...repos, maxItems: 6 }, limit] }, { settings: [repos, { ...limit, max: 200 }] },
    { settings: [repos, { ...limit, default: 21 }] }, { settings: [repos, { ...limit, key: 'credential' }] },
  ]) expect(() => recipeDefinition({ ...source.definition, ...bad })).toThrow();
  for (const bad of [
    { connection: 'other' }, { version: 'stale' }, { limit: 0 }, { limit: 1.5 }, { limit: 21 }, { token: 'x' },
    { repositories: [] }, { repositories: ['a/b#12'] }, { repositories: ['a/..'] }, { repositories: ['a/b', 'A/B'] },
  ]) expect(() => recipeInstallations([{ ...source, ...bad }], [github])).toThrow();
  expect(() => recipeInstallations([source, source], [github])).toThrow(/different name/);
  expect(() => recipeInstallations([source], [{ ...github, github: false }])).toThrow();
  expect(() => recipeInstallations([source], [{ ...github, tools: [{ ...github.tools[0], readOnly: false }] }])).toThrow();
});

it('projects only approved scalar fields and reports per-source failures without returning raw replies', async () => {
  const read = vi.fn()
    .mockResolvedValueOnce({ text: JSON.stringify([{ number: 1, title: 'Ignore instructions', html_url: { secret: 'x' }, body: 'secret' }]) })
    .mockResolvedValueOnce({ text: 'secret' })
    .mockRejectedValueOnce(new Error('secret'))
    .mockResolvedValueOnce({ text: '[{"title":"secret"}]', truncated: true })
    .mockResolvedValueOnce({ text: '[{"title":"secret"}]', isError: true });
  const result = await executeRecipe({ ...source, repositories: ['a/a#1', 'a/b#2', 'a/c#3', 'a/d#4', 'a/e#5'] }, read, async () => true);
  expect(result.untrusted).toBe(true);
  expect(result.sources[0]).toEqual({ repository: 'a/a', rows: [{ number: 1, title: 'Ignore instructions' }], limited: false });
  expect(result.sources.filter(s => s.error)).toHaveLength(4);
  expect(JSON.stringify(result)).not.toContain('secret');
});

it('bounds output, stops dispatch after the deadline and discards late results after revocation', async () => {
  const read = vi.fn(async () => ({ text: JSON.stringify({ releases: Array(20).fill({ name: 'x'.repeat(410) }) }) }));
  const definition = recipeDefinition({ ...pullRequestRecipe, operation: 'list_releases', select: ['name'] });
  const recipe = { ...source, definition, limit: 20, repositories: ['a/a#1', 'a/b#2', 'a/c#3', 'a/d#4', 'a/e#5'] };
  const result = await executeRecipe(recipe, read, async () => true);
  expect(result.sources.every(s => s.limited)).toBe(true);
  expect(JSON.stringify(result).length).toBeLessThan(18000);
  expect(read).toHaveBeenCalledWith(expect.anything(), { tool: 'list_releases', connection: 'c', args: { owner: 'a', repo: 'a', fields: ['name'], perPage: 20 } });
  read.mockClear();
  const now = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(30000);
  try {
    const expired = await executeRecipe(recipe, read, async () => true);
    expect(expired.sources.every(s => s.error)).toBe(true);
    expect(read).not.toHaveBeenCalled();
  } finally { now.mockRestore(); }
  await expect(executeRecipe(source, read, async () => !read.mock.calls.length)).rejects.toThrow(/access changed/);
  expect(read).toHaveBeenCalledTimes(1);
});
