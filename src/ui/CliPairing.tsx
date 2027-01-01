import { HostedTerms } from './HostedTerms';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { app } from '../client/app';
import { api, ApiError, personalApi } from '../client/network';

type Account = {
  user: { id: string; email: string };
  workspaces: { id: string; name: string; role: string }[];
};
type Methods = { methods: { id: string; label: string; icon: string }[] };

function SignIn() {
  const methods = useQuery({ queryKey: ['cli-login'], queryFn: () => api<Methods>('/api/login-methods'), retry: false });
  const login = useMutation({ mutationFn: (id: string) => app.signIn(id) });
  return <>
    <p>Sign in to choose which workspace to share with your terminal.</p>
    {methods.data?.methods.map(m =>
      <button key={m.id} className="btn primary gate-btn" disabled={login.isPending} onClick={() => login.mutate(m.id)}>
        <i className={'ti ' + m.icon} aria-hidden="true" /> Continue with {m.label}
      </button>)}
    <HostedTerms signIn />
    {methods.isPending && <p role="status">Loading sign-in options…</p>}
    {(methods.isError || methods.data?.methods.length === 0 || login.error) &&
      <p role="alert">{login.error?.message ?? 'Sign-in is unavailable. Check this server’s login settings.'} <a href={location.href}>Reload</a></p>}
  </>;
}

const formatCode = (code: string) => code.toUpperCase().replace(/[ -]/g, '').replace(/^(.{4})(.+)$/, '$1-$2');

function Consent({ user, workspaces }: Account) {
  const initial = new URLSearchParams(location.search).get('code') ?? '';
  const [code, setCode] = useState(/^[a-z2-9]{4}-?[a-z2-9]{4}$/i.test(initial) ? formatCode(initial) : '');
  const [matched, setMatched] = useState(false);
  const [workspaceId, setWorkspaceId] = useState(workspaces.length === 1 ? workspaces[0].id : '');
  const [scope, setScope] = useState('read');
  const selected = workspaces.find(w => w.id === workspaceId);
  const valid = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(code);
  const consent = useMutation({
    mutationFn: async (decision: 'approve' | 'deny') => {
      await personalApi(user.id)('/api/cli', {
        method: 'POST', body: JSON.stringify({ userCode: code, decision, ...(decision === 'approve' && { workspaceId, scope }) }),
      });
      return decision;
    },
  });

  if (consent.data) return <div role="status">
    {consent.data === 'approve'
      ? <p>Approved for <strong>{selected?.name}</strong>. Return to the terminal to finish. You can revoke access under Settings → Agents &amp; API in that workspace.</p>
      : <p>Connection denied. The terminal has no access to your workspace.</p>}
    <a href="/">Open Sage</a>
  </div>;

  return <>
    <p>Signed in as <strong>{user.email}</strong></p>
    <div className="field">
      <label htmlFor="cli-code">Code from your terminal</label>
      <input className="input" id="cli-code" value={code} autoComplete="off" spellCheck={false} maxLength={10} placeholder="XXXX-XXXX"
        disabled={consent.isPending} onChange={e => { setCode(formatCode(e.target.value)); setMatched(false); consent.reset(); }} />
    </div>
    <p className="cli-warning">Only continue if you ran <code>sage connect</code> yourself. Never approve a code someone sent you.</p>
    <div className="field">
      <label htmlFor="cli-workspace">Workspace</label>
      <select className="input" id="cli-workspace" disabled={consent.isPending} value={workspaceId}
        onChange={e => { setWorkspaceId(e.target.value); setScope('read'); }}>
        <option value="" disabled>Choose a workspace</option>
        {workspaces.map(w => <option key={w.id} value={w.id}>{w.name} · {w.role}</option>)}
      </select>
    </div>
    <div className="field">
      <label htmlFor="cli-access">Access</label>
      <select className="input" id="cli-access" value={scope} disabled={!selected || consent.isPending} onChange={e => setScope(e.target.value)}>
        <option value="read">Read only</option>
        {selected && selected.role !== 'reader' && <option value="write">Read and write</option>}
      </select>
      <span className="small muted">{scope === 'write' ? 'This terminal can read, export, edit and delete content.' : 'This terminal can read and export the whole workspace.'} Access continues until revoked.</span>
    </div>
    <label className="cli-match">
      <input type="checkbox" disabled={!valid || consent.isPending} checked={matched} onChange={e => setMatched(e.target.checked)} />
      This code matches the one in my terminal.
    </label>
    {consent.error && <p className="error small" role="alert">{consent.error.message} <a href={location.href}>Reload</a></p>}
    <div className="row-flex">
      <button className="btn" disabled={consent.isPending || !valid} onClick={() => consent.mutate('deny')}>Deny</button>
      <button className="btn primary" disabled={consent.isPending || !valid || !matched || !selected} onClick={() => consent.mutate('approve')}>Allow access</button>
    </div>
  </>;
}

export function CliPairing() {
  const account = useQuery({
    queryKey: ['cli-consent'], queryFn: () => api<Account>('/api/cli'), gcTime: 0, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const theme = app.ui.get().theme;
  return <main className="landing cli-pairing" data-theme={theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme}>
    <div className="landing-card">
      <div className="cli-origin"><i className="ti ti-terminal-2" aria-hidden="true" /> {location.origin}</div>
      <h1>Connect Sage CLI</h1>
      {window.top !== window.self ? <p role="alert">Open this page directly in a browser.</p>
        : account.data ? <Consent {...account.data} />
        : account.error instanceof ApiError && account.error.code === 'signin' ? <SignIn />
        : account.isPending ? <p role="status">Checking your account…</p>
        : <p role="alert">{account.error?.message ?? 'Sage couldn’t verify your account.'} <a href={location.href}>Reload</a></p>}
    </div>
  </main>;
}
