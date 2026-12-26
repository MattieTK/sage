import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BACKGROUND_MODELS, DEFAULT_BACKGROUND_MODEL, backgroundModelInfo, backgroundModelProblem } from '../../shared/agents';
import type { AgentShare } from '../../shared/agent-sharing';
import type { TeamChange, TeamSettings, TeamView } from '../../shared/team-agent';
import { confirmDialog } from './Dialogs';
import { app } from '../client/app';
import { personalApi } from '../client/network';
import { useObservable } from '../client/observable';

export function TeamAgent({ publication }: { publication: AgentShare }) {
  const { id, revision, teamApproval } = publication;
  const user = app.me.id, workspace = app.workspaceId;
  const qc = useQueryClient();
  const key = ['team-agent', user, workspace, id, publication.version];
  const url = '/api/workspaces/' + workspace + '/team-agents/' + id;
  const [editing, edit] = useState(false);
  const api = personalApi(user);
  const q = useQuery({ queryKey: key, queryFn: ({ signal }) => api<TeamView>(url, { signal }),
    gcTime: 0, retry: false, refetchInterval: q => q.state.data?.busy ? 2000 : 30000 });
  const change = useMutation({
    gcTime: 0, retry: false, networkMode: 'always',
    mutationFn: async (data: TeamChange) => {
      if (user !== app.me.id || workspace !== app.workspaceId) throw new Error('Reopen the shared agent in its workspace.');
      await qc.cancelQueries({ queryKey: key });
      return api<TeamView>(url, { method: 'POST', body: JSON.stringify(data) });
    },
    onSuccess: view => { qc.setQueryData(key, view); edit(false); },
    onError: () => void q.refetch(),
  });
  const providers = useObservable(app.session, s => s.instance?.providers);
  if (q.error) return <p role="alert">{q.error.message} <button className="btn small" onClick={() => q.refetch()}>Reload</button></p>;
  if (!q.data) return <p role="status">Checking workspace schedule…</p>;
  const { installation: job, busy, manager, canRun, nextRunAt, results } = q.data;
  const configure = manager && publication.role !== 'view';
  if (!job && !configure) return null;
  const version = job?.version ?? null;
  const problem = job && backgroundModelProblem(job.model, providers);
  return <section className="agent-bar" aria-label="Run for workspace">
    <b>Run for workspace</b>
    <div className="small muted">Runs as the workspace owner and can edit shared notes. Everyone here sees the results. Uses the workspace allowance without personal connections or web access.</div>
    {job && <>
      <span className="small">{backgroundModelInfo(job.model).label} · {busy ? 'Working…' : nextRunAt ? 'Next run ' + new Date(nextRunAt).toLocaleString() : job.enabled ? 'Check schedule setup' : 'Runs on request'}</span>
      {job.revision !== revision && <details><summary>Running an earlier version · Review instructions</summary><pre className="private-text">{job.instructions}</pre></details>}
      {problem && <p role="alert">{problem}</p>}
    </>}
    <div className="agent-bar-row">
      {job && canRun && !busy && <button className="btn small" disabled={change.isPending || !!problem}
        onClick={() => change.mutate({ action: 'run', version })}>Run for workspace</button>}
      {job && busy && manager && <button className="btn small" disabled={change.isPending}
        onClick={() => change.mutate({ action: 'stop', version })}>Stop</button>}
      {configure && !editing && <button className="btn small" disabled={change.isPending}
        onClick={() => edit(true)}>{job ? 'Review workspace setup' : 'Set up for workspace'}</button>}
      {manager && job && !editing && <button className="btn small ghost" disabled={change.isPending}
        onClick={async () => {
          if (await confirmDialog({ title: 'Remove workspace job?', message: 'This stops the job, removes its schedule and hides its answers for everyone.', confirmLabel: 'Remove', danger: true }))
            change.mutate({ action: 'remove', version });
        }}>Remove workspace job</button>}
    </div>
    {editing && configure && <TeamForm key={String(version) + revision} job={job} cancel={() => edit(false)} pending={change.isPending}
      save={settings => change.mutate({ action: 'install', version, settings, publication: { id, revision, approval: teamApproval } })} />}
    {change.error && <p role="alert">{change.error.message}</p>}
    {results?.slice().reverse().map(r => <details key={r.id}><summary>Workspace answer · {new Date(r.at).toLocaleString()}</summary>
      <pre className="private-text">{r.text}</pre></details>)}
  </section>;
}

function TeamForm({ job, cancel, save, pending }: { job: TeamView['installation']; cancel: () => void; save: (s: TeamSettings) => void; pending: boolean }) {
  const [settings, set] = useState<TeamSettings>({
    enabled: false, allowRunners: false, model: job?.model ?? DEFAULT_BACKGROUND_MODEL,
    timezone: job?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, schedule: job?.schedule ?? 'daily at 9am',
  });
  const problem = backgroundModelProblem(settings.model, useObservable(app.session, s => s.instance?.providers));
  return <form className="connection-grants" onSubmit={e => { e.preventDefault(); save(settings); }}>
    <p className="small">Approve the published instructions above.{job && ' This stops the previous job and starts a new history. Earlier answers will no longer appear here.'}</p>
    <label className="field">Model<select className="input" value={settings.model} onChange={e => set({ ...settings, model: e.target.value })}>
      {BACKGROUND_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
    </select></label>
    <label><input type="checkbox" checked={settings.allowRunners} onChange={e => set({ ...settings, allowRunners: e.target.checked })} /> Let everyone with Run access trigger this job</label>
    <label><input type="checkbox" checked={settings.enabled} onChange={e => set({ ...settings, enabled: e.target.checked })} /> Enable schedule</label>
    {settings.enabled && <>
      <label className="field">Schedule<input className="input" required maxLength={150} value={settings.schedule} onChange={e => set({ ...settings, schedule: e.target.value })} /></label>
      <label className="field">Time zone<input className="input" required value={settings.timezone} onChange={e => set({ ...settings, timezone: e.target.value })} /></label>
    </>}
    {problem && <p role="alert">{problem}</p>}
    <div className="agent-bar-row">
      <button type="button" className="btn small" disabled={pending} onClick={cancel}>Cancel</button>
      <button type="submit" className="btn small primary" disabled={pending || (settings.enabled && !!problem)}>{settings.enabled ? 'Approve and enable' : 'Approve workspace job'}</button>
    </div>
  </form>;
}
