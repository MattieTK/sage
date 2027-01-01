// A portable recipe contains no credential, connection, free-form request or executable code.
// Its private installation pins a discovered tool revision and a bounded set of repositories.
import type { ConnectionInfo, ToolGrant } from './connections';

export const RECIPE_CONNECTION = 'sage.recipes'; // Connection IDs use base64url.
export const RECIPE_LIMIT = 4;
export const operations = {
  list_pull_requests: { label: 'Open pull requests', fields: ['number', 'title', 'html_url', 'created_at', 'updated_at', 'draft'] },
  list_releases: { label: 'Releases', fields: ['tag_name', 'name', 'html_url', 'published_at', 'prerelease'] },
};
export type Recipe = {
  version: 1;
  name: string;
  provider: 'github';
  operation: keyof typeof operations;
  settings: [
    { key: 'repositories'; type: 'approvedRepositories'; maxItems: number },
    { key: 'limit'; type: 'integer'; min: 1; max: number; default: number },
  ];
  select: string[];
};

export interface InstalledRecipe {
  definition: Recipe;
  connection: string;
  version: string;
  repositories: string[];
  limit: number;
}

export const pullRequestRecipe: Recipe = {
  version: 1, name: 'review_open_prs', provider: 'github', operation: 'list_pull_requests',
  settings: [
    { key: 'repositories', type: 'approvedRepositories', maxItems: 5 },
    { key: 'limit', type: 'integer', min: 1, max: 20, default: 10 },
  ],
  select: ['number', 'title', 'html_url'],
};

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

const count = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= max;

export function recipeDefinition(value: unknown): Recipe {
  if (!exact(value, ['version', 'name', 'provider', 'operation', 'settings', 'select']) || value.version !== 1 ||
      value.provider !== 'github' || (value.operation !== 'list_pull_requests' && value.operation !== 'list_releases'))
    throw new Error('Use a version 1 GitHub recipe for list_pull_requests or list_releases. Remove any extra fields.');
  if (typeof value.name !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(value.name))
    throw new Error('Start the tool name with a letter and use up to 48 lowercase letters, digits or underscores.');
  const fields = operations[value.operation].fields;
  if (!Array.isArray(value.select) || !count(value.select.length, fields.length) || new Set(value.select).size !== value.select.length ||
      value.select.some(field => !fields.includes(field)))
    throw new Error('Choose unique result fields from ' + fields.join(', ') + '.');
  const [repos, limit] = Array.isArray(value.settings) && value.settings.length === 2 ? value.settings : [];
  if (!exact(repos, ['key', 'type', 'maxItems']) || repos.key !== 'repositories' || repos.type !== 'approvedRepositories' || !count(repos.maxItems, 5) ||
      !exact(limit, ['key', 'type', 'min', 'max', 'default']) || limit.key !== 'limit' || limit.type !== 'integer' ||
      limit.min !== 1 || !count(limit.max, 20) || !count(limit.default, limit.max))
    throw new Error('Use repositories (1–5) followed by a limit (1–20) and a default in that range.');
  return {
    version: 1, name: value.name, provider: 'github', operation: value.operation,
    settings: [
      { key: 'repositories', type: 'approvedRepositories', maxItems: repos.maxItems },
      { key: 'limit', type: 'integer', min: 1, max: limit.max, default: limit.default },
    ],
    select: value.select,
  };
}

export function recipeTool(c: ConnectionInfo, definition: Recipe) {
  return c.github && c.tools.find(t => t.name === definition.operation && t.readOnly) || undefined;
}

export function recipeInstallations(input: unknown, connections: ConnectionInfo[]): InstalledRecipe[] {
  if (!Array.isArray(input) || input.length > RECIPE_LIMIT) throw new Error('Choose up to four recipes.');
  const names = new Set<string>();
  return input.map(value => {
    if (!exact(value, ['definition', 'connection', 'version', 'repositories', 'limit']))
      throw new Error('Check the recipe settings.');
    const definition = recipeDefinition(value.definition);
    if (names.has(definition.name)) throw new Error('Use a different name for each recipe.');
    names.add(definition.name);
    const connection = connections.find(c => c.id === value.connection);
    const tool = connection && recipeTool(connection, definition);
    if (!connection || !tool || tool.version !== value.version)
      throw new Error('The GitHub tool changed or is unavailable. Refresh the connection and review the recipe.');
    if (!count(value.limit, definition.settings[1].max)) throw new Error('Check the result limit for ' + definition.name + '.');
    if (!Array.isArray(value.repositories) || !count(value.repositories.length, definition.settings[0].maxItems) ||
        value.repositories.some(r => typeof r !== 'string' || !/^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i.test(r) || /\/\.{1,2}$/.test(r)))
      throw new Error('For ' + definition.name + ', enter 1–' + definition.settings[0].maxItems + ' repositories as owner/repo.');
    const repositories = value.repositories.map((r: string) => r.toLowerCase());
    if (new Set(repositories).size !== repositories.length) throw new Error('Enter each repository once.');
    return { definition, connection: connection.id, version: tool.version, repositories, limit: value.limit };
  });
}

export function recipeGrant(r: InstalledRecipe): ToolGrant {
  return { connection: r.connection, tool: r.definition.operation, version: r.version, repositories: r.repositories };
}
