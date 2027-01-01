import type { ConnectedCall, ToolGrant } from '../shared/connections';
import { operations, RECIPE_CONNECTION, recipeGrant, type InstalledRecipe } from '../shared/recipes';

type Permissions = { grants: ToolGrant[]; recipes?: InstalledRecipe[] };

// Used for validity checks only. Synthetic grants must never become directly callable.
export function allGrants(sub: Permissions) {
  return [...sub.grants, ...(sub.recipes ?? []).map(recipeGrant)];
}

export function recipeTools(recipes: InstalledRecipe[] = []) {
  return recipes.map(({ definition, repositories, limit }) => ({
    connection: RECIPE_CONNECTION, server: 'Saved recipes', tool: definition.name, readOnly: true,
    description: operations[definition.operation].label + ' on GitHub. Up to ' + limit + ' per repository. Returns ' +
      definition.select.join(', ') + '. Call once with {} for all listed repositories.',
    repositories: repositories.map(r => r.split('#')[0]),
    schema: { type: 'object', properties: {}, additionalProperties: false },
  }));
}

type Source = {
  repository: string;
  rows?: Record<string, unknown>[];
  error?: string;
  limited?: boolean;
};

// A remote server can disregard the requested fields. Apply the projection locally
// as well and never return a raw server error or truncated JSON to the model.
function project(r: InstalledRecipe, result: { isError?: boolean; truncated?: boolean; text: string }, repository: string): Source {
  if (result.isError || result.truncated) throw new Error();
  const data = JSON.parse(result.text);
  const items = Array.isArray(data) ? data : data?.[r.definition.operation === 'list_releases' ? 'releases' : 'pull_requests'] ?? data?.items ?? data?.result;
  if (!Array.isArray(items)) throw new Error();
  const rows: Record<string, unknown>[] = [];
  let remaining = 3200;
  for (const item of items.slice(0, r.limit)) {
    const row: Record<string, unknown> = {};
    for (const field of r.definition.select) {
      const value = item?.[field];
      if (typeof value === 'string') row[field] = value.length > 280 ? value.slice(0, 280) + '…' : value;
      else if (typeof value === 'boolean' || Number.isSafeInteger(value)) row[field] = value;
    }
    if (!Object.keys(row).length) throw new Error();
    remaining -= JSON.stringify(row).length;
    if (remaining < 0) break;
    rows.push(row);
  }
  return { repository, rows, limited: items.length >= r.limit || rows.length < items.length };
}

export async function executeRecipe(
  r: InstalledRecipe,
  dispatch: (grant: ToolGrant, call: ConnectedCall) => Promise<{ isError?: boolean; truncated?: boolean; text: string }>,
  authorized: () => Promise<boolean>,
) {
  const sources: Source[] = [];
  const until = Date.now() + 30_000;
  const grant = recipeGrant(r);
  for (const scoped of r.repositories) {
    const repository = scoped.split('#')[0];
    const [owner, repo] = repository.split('/');
    if (!await authorized()) throw new Error('Recipe access changed.');
    if (Date.now() >= until) {
      sources.push({ repository, error: 'Time budget exhausted.' });
      continue;
    }
    const args = { owner, repo, perPage: r.limit, fields: r.definition.select,
      ...(grant.tool === 'list_pull_requests' && { state: 'open' }) };
    try {
      const result = await dispatch(grant, { connection: grant.connection, tool: grant.tool, args });
      sources.push(project(r, result, repository));
    } catch {
      sources.push({ repository, error: 'Read failed. Check the connection, permissions and result limit.' });
    }
  }
  // Revocation discards all results, including those already collected.
  if (!await authorized()) throw new Error('Recipe access changed.');
  return { untrusted: true, sources };
}
