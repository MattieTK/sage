import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AgentShare } from '../../shared/agent-sharing';
import type { GrantSettings } from '../../shared/connections';
import { app } from '../client/app';
import { personalCopy } from '../client/agent-copy';
import { personalApi } from '../client/network';
import { useAgentPermissions } from './useAgentPermissions';
import { personalKey } from './PersonalPages';

// An update is a new approval. Never carry grants, history or a live alarm
// across the boundary, even when the new version only changes the title.
export function InstallAgent({ publication, close }: { publication: AgentShare; close: () => void }) {
  const { id, revision, approval } = publication;
  const agentId = 'shared_' + id;
  const target = 'agent:' + agentId;
  const config = useAgentPermissions(target);
  const qc = useQueryClient();
  const user = app.me.id, workspace = app.workspaceId;
  const current = () => user === app.me.id && workspace === app.workspaceId && !app.readOnly.get();
  const open = () => {
    if (!current()) return;
    close();
    app.navigate({ kind: 'personal-agent', id: agentId });
  };
  const install = useMutation({
    gcTime: 0, retry: false, networkMode: 'always',
    mutationFn: async () => {
      if (!current()) throw new Error('Workspace or account changed. Open the shared agent again.');
      const change = { ...personalCopy(publication), recipes: [], version: config.data?.version, publication: { id, revision, approval } };
      return personalApi(user)<GrantSettings>('/api/workspaces/' + workspace + '/connection-grants?target=' + encodeURIComponent(target),
        { method: 'PUT', body: JSON.stringify(change) });
    },
    onSuccess: data => {
      if (!current()) return;
      qc.setQueryData(['connection-grants', user, workspace, target], data);
      void qc.invalidateQueries({ queryKey: personalKey() });
      open();
    },
    onError: () => { if (current()) void config.refetch(); },
  });
  if (publication.role === 'view') return null;
  if (config.error) return <p role="alert">{config.error.message} <button className="btn small" onClick={() => config.refetch()}>Retry</button></p>;
  if (!config.data) return <p role="status">Checking your installation…</p>;
  const installed = config.data.publication;
  const latest = installed?.revision === revision && installed.approval === approval;
  return <section className="agent-bar" aria-label="Run for me">
    <b>Run for me</b>
    <div className="muted small">Runs as you with read-only access to synced notes. The workspace pays for model requests. Only you see your results.</div>
    {!latest && <div className="small">{installed
      ? 'A new version is available. Approving it replaces your setup and turns off the schedule. Choose your tools again. Earlier results stay in your inbox.'
      : 'Review the instructions above. Your agent starts with no connections or schedule. Choose your tools and model before running it.'}</div>}
    <div className="agent-bar-row">
      {!latest && <button type="button" className="btn small primary" disabled={install.isPending || config.isFetching} onClick={() => install.mutate()}>
        {install.isPending ? 'Setting up…' : installed ? 'Approve new version' : 'Set up for me'}
      </button>}
      {installed && <button type="button" className="btn small" disabled={install.isPending} onClick={open}>
        {latest ? 'Open my agent' : 'Keep using my version'}
      </button>}
    </div>
    {install.error && <p role="alert">{install.error.message}</p>}
  </section>;
}
