import { useState } from 'react';
import type { GrantSettings } from '../../shared/connections';
import {
  operations, pullRequestRecipe, recipeDefinition, recipeInstallations, recipeTool, RECIPE_LIMIT,
  type InstalledRecipe, type Recipe,
} from '../../shared/recipes';

function draft(r?: InstalledRecipe) {
  return {
    source: JSON.stringify(r?.definition ?? pullRequestRecipe, null, 2),
    connection: r?.connection ?? '', version: r?.version ?? '',
    repositories: r?.repositories.join(', ') ?? '', limit: r ? String(r.limit) : '',
  };
}

type Draft = ReturnType<typeof draft>;

function parse(d: Draft) {
  try {
    const definition = recipeDefinition(JSON.parse(d.source));
    return { definition };
  } catch (e) {
    return { error: e instanceof SyntaxError ? 'Enter a complete JSON definition.' : (e as Error).message };
  }
}

function bind(d: Draft, definition: Recipe): InstalledRecipe {
  return {
    definition, connection: d.connection, version: d.version,
    repositories: d.repositories.split(/[,\s]+/).filter(Boolean),
    limit: d.limit ? Number(d.limit) : definition.settings[1].default,
  };
}

// Keep drafts in the parent while the agent's Tools section is collapsed.
export function useRecipes(data: GrantSettings) {
  const [initial] = useState(() => (data.recipes ?? []).map(draft));
  const [rows, set] = useState(initial);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);
  const values = () => recipeInstallations(rows.map(d => {
    const { definition, error } = parse(d);
    if (!definition) throw new Error(error);
    return bind(d, definition);
  }), data.connections);

  const editor = <section aria-label="Saved recipes" className="connection-grants">
    <div className="agent-bar-row">
      <b>Saved recipes</b>
      {rows.length < RECIPE_LIMIT && <button className="btn small" type="button" onClick={() => set([...rows, draft()])}>Add recipe</button>}
    </div>
    <span className="muted small">Combine read-only GitHub requests into one tool. Only the saved settings can be used. Direct tool access below is optional.</span>
    {rows.map((d, i) => {
      const update = (fields: Partial<Draft>) => set(rows.map((r, j) => j === i ? { ...d, ...fields } : r));
      const { definition, error } = parse(d);
      const available = definition ? data.connections.filter(c => recipeTool(c, definition)) : [];
      const account = available.find(c => c.id === d.connection);
      const tool = account && definition && recipeTool(account, definition);
      const stale = d.connection && (!tool || d.version !== tool.version);
      const r = definition && bind(d, definition);
      return <div className="connection-form connection-grants" key={i}>
        <div className="agent-bar-row">
          <strong style={{ overflowWrap: 'anywhere' }}>{definition?.name ?? 'Recipe ' + (i + 1)}</strong>
          <span className="spacer" />
          <button type="button" className="btn small" onClick={() => set(rows.filter((_, j) => j !== i))}>Remove recipe</button>
        </div>
        <details>
          <summary>View or paste a recipe</summary>
          <label className="field">Definition (JSON)
            <textarea rows={10} className="input mono" maxLength={4096} value={d.source} spellCheck={false}
              onChange={e => update({ source: e.target.value, connection: '', version: '', limit: '' })} />
          </label>
          <span className="muted small">Keep secrets in Connections. Paste only the definition. Changing it resets the connection and limit.</span>
        </details>
        {error && <p role="alert">{error}</p>}
        {definition && r && <>
          <span>{operations[definition.operation].label} · {definition.select.join(', ')}</span>
          {stale && <span role="alert">This tool changed or was removed. Choose a connection again or remove this recipe.</span>}
          {available.length ? <label className="field">GitHub connection
            <select className="input" value={!stale ? d.connection : ''} onChange={e => {
              const c = available.find(c => c.id === e.target.value);
              update({ connection: c?.id ?? '', version: c ? recipeTool(c, definition)!.version : '' });
            }}>
              <option value="">Choose a connection…</option>
              {available.map(c => <option key={c.id} value={c.id}>{c.name} · {c.id.slice(-6)}</option>)}
            </select>
          </label> : <span role="status">Connect GitHub in <a href="/settings/connections" target="_blank" rel="noreferrer">Settings → Connections</a> and refresh tools to enable {definition.operation}.</span>}
          <label className="field">Repositories (up to {definition.settings[0].maxItems})
            <input className="input" maxLength={750} value={d.repositories} placeholder="owner/repo, owner/other" onChange={e => update({ repositories: e.target.value })} />
          </label>
          <label className="field">Results per repository (1–{definition.settings[1].max})
            <input className="input" type="number" min={1} max={definition.settings[1].max} placeholder={String(definition.settings[1].default)}
              value={d.limit} onChange={e => update({ limit: e.target.value })} />
          </label>
          <span className="muted small">{definition.operation} · {r.repositories.length} GitHub {r.repositories.length === 1 ? 'call' : 'calls'} per use. The selected model sees the results.</span>
        </>}
      </div>;
    })}
  </section>;
  return { editor, count: rows.length, values, dirty };
}
