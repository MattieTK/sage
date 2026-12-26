import { useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { app } from '../client/app';
import { personalApi } from '../client/network';
import { limitFields, type InstancePolicy, type InstanceStatus, type Limit } from '../../shared/instance';

export function InstanceSettings({ user }: { user: string }) {
  const id = useId();
  const client = useQueryClient();
  const queryKey = ['instance', user];
  const api = personalApi(user);
  const query = useQuery({ queryKey, queryFn: () => api<InstanceStatus>('/api/instance'), retry: false, gcTime: 0, networkMode: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false });
  const save = useMutation({
    networkMode: 'always',
    mutationFn: (policy: InstancePolicy) => api<InstanceStatus>('/api/instance', { method: 'PUT', body: JSON.stringify(policy) }),
    onSuccess(data) {
      client.setQueryData(queryKey, data);
      void client.invalidateQueries({ queryKey: ['ai-quota'] });
      void client.invalidateQueries({ queryKey: ['files'] });
      app.toast({ title: 'Instance limits saved' });
    },
  });
  const data = query.data;
  if (!data || query.isError) return query.isError
    ? <p role="alert">{query.error.message} <button className="btn" onClick={() => void query.refetch()}>Retry</button></p>
    : <p role="status">Loading instance settings…</p>;
  const features = [
    ['Workers AI', data.providers.workers ? 'Configured for chat and agents' : 'No AI binding. Add one to use Cloudflare models.'],
    ['OpenAI', data.providers.openai ? 'Server key configured for chat and agents' : 'Personal chat keys only. Set OPENAI_API_KEY for agents.'],
    ['Anthropic', data.providers.anthropic ? 'Server key configured for chat' : 'Personal chat keys only. Set ANTHROPIC_API_KEY for server funding.'],
    ['GitHub connections', data.githubApp ? 'GitHub App configured' : 'Token only. Configure a GitHub App to enable OAuth.'],
    ['Usage analytics', data.analytics ? 'Analytics Engine configured' : 'No dataset configured'],
  ];
  return (
    <div style={{ maxWidth: 580 }}>
      <h3 style={{ marginTop: 0 }}>Instance limits</h3>
      <p className="muted">Changes apply to everyone on this {data.mode} server. Lower limits keep existing files, workspaces and today’s usage.</p>
      <form key={data.revision} onSubmit={e => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const limits = { ...data.limits };
        for (const key of Object.keys(limitFields) as Limit[]) {
          const raw = form.get(key);
          if (raw === '' && (key === 'workspaces' || key === 'chat' || key === 'agents')) limits[key] = null;
          else limits[key] = Number(raw);
        }
        save.mutate({ limits, revision: data.revision });
      }}>
        {(Object.keys(limitFields) as Limit[]).map(key => {
          const spec = limitFields[key];
          const optional = data.mode === 'private' && spec.privateUnlimited;
          return <div className="field" key={key}>
            <label htmlFor={id + key}>{spec.label}{optional && ' · leave blank for unlimited'}</label>
            <input id={id + key} className="input" name={key} type="number" inputMode="numeric" min={spec.min} max={spec.max}
              required={!optional} disabled={save.isPending} defaultValue={data.limits[key] ?? ''} placeholder={optional ? 'Unlimited' : undefined} />
          </div>;
        })}
        <p className="small muted">Storage spans all workspaces an account owns. {data.overrides && 'Individual storage overrides take precedence. '}
          Uploads are capped at {limitFields.uploadMB.max} MB. Daily limits reset at midnight UTC and include tool follow-ups. Zero turns off the allowance. Personal API keys are separate.</p>
        {save.error && <p role="alert">{save.error.message} <button type="button" className="btn" onClick={() => { save.reset(); void query.refetch(); }}>Reload</button></p>}
        <button className="btn primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save limits'}</button>
      </form>
      <h3>Server configuration</h3>
      <p className="muted small">These checks show configured bindings. They don’t test credentials or provider balances.</p>
      <div className="field"><strong>Files · {data.storage}</strong><span className="small muted">Changing storage requires a data migration.</span></div>
      {features.map(([label, detail]) => <div className="field" key={label}><strong>{label}</strong><span className="small muted">{detail}</span></div>)}
    </div>
  );
}
