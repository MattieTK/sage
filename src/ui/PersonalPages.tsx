import { useQuery } from '@tanstack/react-query';
import { app } from '../client/app';
import { personalApi } from '../client/network';
import { useObservable } from '../client/observable';

export type PersonalEntry = {
  agentId: string; instance: string; active: boolean; name?: string; enabled?: boolean; schedule?: string;
  version?: string; model?: string; hasNext?: boolean; linked?: boolean;
};
export const personalBase = () => '/api/workspaces/' + app.workspaceId + '/subscriptions';
export const personalKey = () => ['subscriptions', app.me.id, app.workspaceId];

export function usePersonalPages(enabled = true) {
  const api = personalApi(app.me.id), url = personalBase();
  const readOnly = useObservable(app.readOnly);
  return useQuery({ queryKey: personalKey(), queryFn: () => api<PersonalEntry[]>(url),
    enabled: enabled && !app.isLocal() && !readOnly, gcTime: 0, staleTime: 15000, retry: false });
}

export function PersonalPages({ sidebar = false, collection = false }: { sidebar?: boolean; collection?: boolean }) {
  const q = usePersonalPages();
  const route = app.activePanel?.route;
  const pages = (q.data ?? []).filter(p => p.active).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  if (app.isLocal() || (sidebar && !pages.length)) return null;
  return <div className={sidebar ? '' : 'personal-pages'}>
    {!sidebar && <>
      <div className="row-flex agent-section">
        <h4>Personal</h4>
        {collection && <button type="button" className="btn small" onClick={() => app.navigate({ kind: 'personal-agent', id: 'new' })}>
          <i aria-hidden="true" className="ti ti-plus" /> New personal agent
        </button>}
      </div>
      {q.error ? <div role="alert">Couldn’t load personal agents. <button className="btn small" onClick={() => q.refetch()}>Retry</button></div>
        : q.isPending ? <div className="muted small">Loading personal agents…</div>
        : !pages.length && <div className="muted small">Your personal agents will appear here. Only you can see them and connect them to your accounts.</div>}
    </>}
    {pages.map(p => <button type="button" key={p.agentId}
      className={sidebar ? 'nav-item' + (route?.kind === 'personal-agent' && route.id === p.agentId ? ' active' : '') : 'personal-page-link'}
      onClick={() => app.navigate({ kind: 'personal-agent', id: p.agentId })}>
      {sidebar && <span className="caret-btn empty" />}
      <i aria-hidden="true" className="ti ti-lock" />
      <span className="label">{p.name || 'Untitled agent'}</span>
      {!sidebar && <span className="muted small">{p.enabled ? p.schedule || 'Runs on request' : 'Off'}</span>}
    </button>)}
  </div>;
}
