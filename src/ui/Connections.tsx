import { useAgentPermissions } from './useAgentPermissions';
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { REPO_TOOLS, type ConnectionInfo, type GrantSettings, type ToolGrant, type GrantChange } from '../../shared/connections';
import { app } from '../client/app';
import { personalApi } from '../client/network';
import { confirmDialog } from './Dialogs';
import { useRecipes } from './RecipeEditor';

const path = '/api/me/connections';

export function ConnectionsTab() {
  const api = personalApi(app.me.id);
  const qc = useQueryClient();
  const [form, setForm] = useState<'github' | 'custom' | null>(null);
  const [failedParam, setFailedParam] = useState(() => new URLSearchParams(location.search).get('connection') === 'failed');
  const formRef = useRef<HTMLFormElement>(null);
  const queryKey = ['connections', app.me.id];
  const q = useQuery({
    queryKey, enabled: !app.isLocal(), gcTime: 0,
    queryFn: () => api<{ githubLogin: boolean; custom: boolean; connections: ConnectionInfo[] }>(path),
  });
  // The token lives in an uncontrolled password field. Keep it out of Query's mutation cache.
  const change = useMutation({
    gcTime: 0,
    mutationFn: async (action: { kind: string; id?: string; service?: string; readForm?: boolean }) => {
      const { readForm, ...input } = action;
      const el = readForm ? formRef.current : null;
      const body = el ? { ...input, ...Object.fromEntries(new FormData(el)) } : input;
      return api<{ redirect?: string }>(path, { method: 'POST', body: JSON.stringify(body) });
    },
    onSuccess: async data => {
      formRef.current?.reset();
      if (failedParam) {
        setFailedParam(false);
        const u = new URL(location.href);
        u.searchParams.delete('connection');
        history.replaceState(history.state, '', u.pathname + u.search + u.hash);
      }
      if (data.redirect) return location.assign(data.redirect);
      setForm(null);
      await Promise.all([qc.invalidateQueries({ queryKey }), qc.invalidateQueries({ queryKey: ['connection-grants'] })]);
      app.toast({ title: 'Connections updated', kind: 'success' });
    },
  });
  const openForm = (next: 'github' | 'custom' | null) => {
    change.reset();
    setForm(next);
  };
  if (app.isLocal()) return <p>Switch to a synced workspace to connect tools.</p>;
  if (q.error) return <p role="alert">{q.error.message} <button className="btn" onClick={() => q.refetch()}>Retry</button></p>;
  if (!q.data) return <p>Loading connections…</p>;
  const { connections, githubLogin, custom } = q.data;
  const busy = change.isPending;
  return (
    <div style={{ maxWidth: 700 }}>
      <h3 style={{ marginTop: 0 }}>Personal connections</h3>
      <p className="muted">Connect a service once. Choose tools for chat below or choose tools on a personal agent’s page. Each starts with no access.</p>
      {failedParam && <p role="alert">Sign-in didn’t finish. Check your access to the service and connect again.</p>}
      {!!connections.length && <div className="card-list">
        {connections.map(c => <div key={c.id}>
          <i className={'ti ' + (c.github ? 'ti-brand-github' : 'ti-plug-connected')} aria-hidden="true" />
          <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
            <b>{c.name}</b>
            <div className="muted small">{c.host} · {c.tools.length} tools{c.github && ' · Read only'}</div>
          </div>
          <button className="btn small" disabled={busy} onClick={() => change.mutate({ kind: 'refresh', id: c.id })}>Refresh tools</button>
          <button className="btn small" disabled={busy} onClick={async () => {
            if (await confirmDialog({ title: 'Disconnect ' + c.name + '?', message: 'Remove this credential from Sage and stop every agent using it. You can also revoke it at the provider.', confirmLabel: 'Disconnect', danger: true }))
              change.mutate({ kind: 'delete', id: c.id });
          }}>Disconnect</button>
        </div>)}
      </div>}
      <div className="agent-bar-row" style={{ marginBlock: 12 }}>
        {githubLogin && <button className="btn primary" disabled={busy} onClick={() => change.mutate({ kind: 'start' })}><i className="ti ti-brand-github" aria-hidden="true" />Connect GitHub</button>}
        <button className={'btn' + (githubLogin ? '' : ' primary')} disabled={busy} onClick={() => openForm('github')}><i className="ti ti-brand-github" aria-hidden="true" />{githubLogin ? 'Use GitHub token' : 'Connect GitHub with a token'}</button>
        <button className="btn" disabled={busy} onClick={() => change.mutate({ kind: 'start', service: 'linear' })}>Connect Linear</button>
        <button className="btn" disabled={busy} onClick={() => change.mutate({ kind: 'start', service: 'notion' })}>Connect Notion</button>
        {custom && <button className="btn" disabled={busy} onClick={() => openForm('custom')}>Add MCP server</button>}
      </div>
      {form && <form ref={formRef} key={form} className="connection-form" onSubmit={e => { e.preventDefault(); change.mutate({ kind: 'add', readForm: true }); }}>
        {form === 'github' ? <>
          <p>Use a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">fine-grained GitHub token</a> limited to the repositories you need. For a PR briefing, grant read access to pull requests. Add Issues or Actions read access as needed.</p>
          <input type="hidden" name="url" value="https://api.githubcopilot.com/mcp/readonly" />
        </> : <>
          <p>Use a trusted Streamable HTTP server. Its operator receives the token and arguments for each tool you call.</p>
          <label className="field">Name<input className="input" name="name" required maxLength={48} placeholder="Project tools" /></label>
          <label className="field">Server URL<input className="input" name="url" type="url" required placeholder="https://example.org/mcp" /></label>
        </>}
        <label className="field">{form === 'github' ? 'GitHub token' : 'Bearer token (optional)'}<input className="input" type="password" name="token" required={form === 'github'} autoComplete="new-password" maxLength={4096} /></label>
        <div className="agent-bar-row">
          <button className="btn primary" disabled={busy}>{busy ? 'Checking tools…' : 'Connect'}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => openForm(null)}>Cancel</button>
        </div>
      </form>}
      {change.error && <p role="alert">{change.error.message}</p>}
      <p className="muted small">Sage encrypts credentials. Tool results go to the selected model and may appear in notes. Refresh tools after a server update and review any changed permissions.</p>
      <h3>In-app chat</h3><ChatGrants />
    </div>
  );
}

function ChatGrants() {
  const q = useAgentPermissions('chat');
  if (app.me.role === 'reader') return <p>You need write access to set up personal tools.</p>;
  if (q.error) return <p role="alert">{q.error.message} <button className="btn" onClick={() => q.refetch()}>Retry</button></p>;
  if (!q.data) return <p>Checking available tools…</p>;
  return <ChatEditor key={q.dataUpdatedAt} data={q.data} />;
}

function ChatEditor({ data }: { data: GrantSettings }) {
  // a chat can only be open once the agent's code has loaded, so if it can't load there is nothing to reset
  const tools = useGrantEditor(data, 'chat', () => void import('../ai/agent').then(m => m.resetAgent(), () => {}));
  return <div className="connection-grants">
    {tools.picker}
    <div className="muted small">Saving starts a fresh chat. After using personal tools, chat asks before it edits workspace pages or calls a website or plugin.</div>
    <div><button className="btn primary small" disabled={tools.pending} onClick={() => tools.save({})}>Save tools</button></div>
    {tools.error && <p role="alert">{tools.error.message}</p>}
  </div>;
}

export function useGrantEditor(data: GrantSettings, target: string, onSaved: () => void) {
  const { connections, version } = data;
  const ws = app.workspaceId, user = app.me.id;
  const api = personalApi(user);
  const url = `/api/workspaces/${ws}/connection-grants?target=${encodeURIComponent(target)}`;
  const qc = useQueryClient();
  const recipes = useRecipes(data);
  const [selected, edit] = useState(data.grants);
  const [search, filter] = useState('');
  const [repos, setRepos] = useState<Record<string, string>>(() => Object.fromEntries(data.grants.map(g => [g.connection, g.repositories?.join(', ') ?? ''])));
  const match = (c: string, t: string, v: string) => (g: ToolGrant) => g.connection === c && g.tool === t && g.version === v;
  const writes = connections.flatMap(c => c.tools.filter(t => !t.readOnly && selected.some(match(c.id, t.name, t.version))).map(t => c.name + ' / ' + t.name));
  const grants = selected.map(g => connections.some(c => c.id === g.connection && c.github)
    ? { ...g, repositories: (repos[g.connection] ?? '').split(/[,\s]+/).filter(Boolean) } : g);
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (change: GrantChange) => {
      if (app.me.id !== user || app.workspaceId !== ws) throw new Error('Account or workspace changed.');
      return api<GrantSettings>(url, { method: 'PUT', body: JSON.stringify(change) });
    },
    onSuccess: data => {
      if (app.me.id !== user || app.workspaceId !== ws) return;
      qc.setQueryData(['connection-grants', user, ws, target], data);
      onSaved();
      app.toast({ title: target === 'chat' ? 'Chat permissions saved' : 'Agent saved', kind: 'success' });
    },
  });
  const submit = async (fields: Pick<GrantChange, 'page' | 'settings'>) => {
    let approved;
    try { approved = recipes.values(); }
    catch (e) { app.toast({ title: 'Check your recipes', message: (e as Error).message }); return; }
    if (recipes.dirty && approved.length) {
      const review = approved.map(r => {
        const account = connections.find(c => c.id === r.connection)!;
        return r.definition.name + ' · ' + account.name + ' · ' + account.id.slice(-6) + ' · ' + r.definition.operation +
          ' · ' + r.repositories.join(', ') + ' · up to ' + r.limit + ' per repository · ' + r.definition.select.join(', ');
      });
      if (!await confirmDialog({ title: 'Approve saved recipes?', confirmLabel: 'Approve', message: review.join('\n') +
        (target === 'chat' ? '\nChat can use these reads.' : '\nThis personal agent can use these reads on a schedule. Saving starts fresh private history.') })) return;
    }
    if (writes.length && !await confirmDialog({ title: 'Allow tools that may make changes?', message: 'These tools can run without asking again, even on a schedule. ' + writes.join(', '), confirmLabel: 'Allow changes', danger: true })) return;
    save.mutate({ ...fields, publication: data.publication, version, grants, recipes: approved, allowWrites: !!writes.length });
  };
  const picker = <div className="connection-grants">
    {data.blocked && <p role="alert">{data.blocked}</p>}
    {recipes.editor}
    {!!connections.length && <>
      <b>Direct tool access</b>
      <div className="muted small">The selected model sees tool results. Connected services and allowed websites receive requests that may include private data.</div>
      <input className="input" type="search" placeholder="Find a tool…" aria-label="Find a tool" value={search} onChange={e => filter(e.target.value)} />
      <div className="connection-tools">
        {connections.map(c => <div key={c.id}>
          <b>{c.name}</b> <span className="muted small">{c.host}</span>
          {c.github && <label>Repositories<input className="input" placeholder="owner/repo, owner/other" value={repos[c.id] ?? ''} onChange={e => setRepos({ ...repos, [c.id]: e.target.value })} /></label>}
          {c.tools.filter(t => (!c.github || REPO_TOOLS.includes(t.name)) && (t.name + ' ' + t.description).toLowerCase().includes(search.trim().toLowerCase())).map(t => {
            const same = match(c.id, t.name, t.version);
            const checked = selected.some(same);
            return <label key={t.name}>
              <input type="checkbox" checked={checked} disabled={save.isPending || (!checked && selected.length >= 16)}
                onChange={() => edit(checked ? selected.filter(g => !same(g)) : [...selected, { connection: c.id, tool: t.name, version: t.version }])} />
              <span><strong>{t.name}</strong> <span className={t.readOnly ? 'muted small' : 'danger small'}>{t.readOnly ? 'Read only' : 'May make changes'}</span>
                <span className="muted small" style={{ display: 'block' }}>{t.description}</span></span>
            </label>;
          })}
        </div>)}
      </div>
    </>}
    {!!selected.length && <div><button className="btn small" disabled={save.isPending} onClick={() => edit([])}>Clear {selected.length} direct tools</button></div>}
  </div>;
  return { picker, save: submit, pending: save.isPending, error: save.error,
    dirty: recipes.dirty || !!data.blocked || JSON.stringify(grants) !== JSON.stringify(data.grants), count: grants.length + recipes.count };
}
