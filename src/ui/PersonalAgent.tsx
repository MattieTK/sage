import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { focusBlock, insertAfterRoot } from './outliner/commands';
import { privateOutline } from '../client/private-outline';
import { Outliner, OutlinerFooter } from './outliner/Outliner';
import { BACKGROUND_MODELS, DEFAULT_BACKGROUND_MODEL, backgroundModelInfo, backgroundModelProblem, groupRuns, type AgentLogItem } from '../../shared/agents';
import type { GrantSettings, PersonalPage, PersonalSettings } from '../../shared/connections';
import { OPENAI_REASONING, openAIReasoning } from '../../shared/models';
import { todayIso } from '../../shared/dates';
import type { AgentStatus } from '../../worker/background-agent';
import { app } from '../client/app';
import { personalApi } from '../client/network';
import { useObservable } from '../client/observable';
import { useAgentPermissions } from './useAgentPermissions';
import { useGrantEditor } from './Connections';
import { personalBase as base, personalKey as key, type PersonalEntry as Entry } from './PersonalPages';
import { confirmDialog } from './Dialogs';
import { ShareAgent } from './AgentSharing';
import { AgentCopy } from './AgentCopy';

type Status = AgentStatus & { instance: string; version: string; paused: boolean; settings: PersonalSettings };

export function PersonalAgentPage({ id, initialTitle, panelId }: { id: string; panelId: string; initialTitle?: string }) {
  const readOnly = useObservable(app.readOnly);
  const q = useAgentPermissions('agent:' + id);
  if (readOnly || app.isLocal()) return <div className="empty-state">You need a synced workspace with write access.</div>;
  if (q.error) return <div className="empty-state" role="alert">{q.error.message} <button className="btn" onClick={() => q.refetch()}>Retry</button></div>;
  if (!q.data) return <div className="empty-state">Opening agent…</div>;
  if (id !== 'new' && !q.data.page) return <div className="empty-state">This personal agent isn’t available in this workspace for your account.</div>;
  return <PersonalEditor panelId={panelId} key={q.data.version ?? 'new'} id={id} initialTitle={initialTitle} data={q.data} reload={() => q.refetch()} />;
}

function Property({ label, icon, children }: { label: string; icon: string; children: ReactNode }) {
  return <label className="prop-row">
    <span className="prop-label"><i className={'ti ti-' + icon} aria-hidden="true" />{label}</span>
    <span className="prop-value">{children}</span>
  </label>;
}

function PersonalEditor({ id, data, reload, initialTitle, panelId }: { id: string; panelId: string; initialTitle?: string; data: GrantSettings; reload: () => void }) {
  const api = personalApi(app.me.id);
  const qc = useQueryClient();
  const queryKey = key();
  const fresh = id === 'new';
  const linked = !!data.publication;
  const [pageId] = useState(() => fresh ? crypto.randomUUID() : id);
  const url = base() + '/' + pageId;
  const [page, setPage] = useState<PersonalPage>(data.page ?? { name: initialTitle ?? '', model: DEFAULT_BACKGROUND_MODEL, instructions: '' });
  const [settings, set] = useState<PersonalSettings>(data.settings ?? {
    enabled: false, schedule: 'daily at 9am', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', memory: '', next: '', sites: [],
  });
  const [outline] = useState(() => privateOutline(page.instructions, instructions => setPage(p => ({ ...p, instructions }))));
  const [initial] = useState({ page, settings });
  const [text, setText] = useState('');
  const [showTools, toggleTools] = useState(!!data.blocked);
  const refresh = () => void qc.invalidateQueries({ queryKey });
  const tools = useGrantEditor(data, 'agent:' + pageId, () => {
    refresh();
    if (fresh) leave({ kind: 'personal-agent', id: pageId });
  });
  const edits = JSON.stringify(initial.page) !== JSON.stringify(page) || JSON.stringify(initial.settings) !== JSON.stringify(settings) || tools.dirty;
  const dirty = fresh || edits;
  const unsaved = edits || (fresh && !!initialTitle);
  useLayoutEffect(() => {
    if (!unsaved) return;
    app.unsavedPanels.add(panelId);
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => {
      app.unsavedPanels.delete(panelId);
      window.removeEventListener('beforeunload', warn);
    };
  }, [panelId, unsaved]);
  function leave(route: Parameters<typeof app.navigate>[0]) {
    const panel = app.ui.get().panels.findIndex(p => p.id === panelId && p.route.kind === 'personal-agent' && p.route.id === id);
    if (panel < 0) return;
    app.unsavedPanels.delete(panelId);
    app.navigate(route, { panel, replace: true });
  }
  const q = useQuery({ queryKey: [...queryKey, pageId], queryFn: () => api<Status | null>(url),
    gcTime: 0, retry: false, enabled: !fresh, refetchInterval: q => q.state.data?.busy || q.state.data?.pending ? 1500 : 30000 });
  const s = q.data;
  const changed = !fresh && !q.isFetching && s !== undefined && s?.version !== data.version;
  useEffect(() => {
    if (changed && !dirty && !text) reload();
  }, [changed, dirty, text, s?.version]);
  const busy = !!s?.busy || !!s?.pending;
  const action = useMutation({
    gcTime: 0,
    mutationFn: (kind: 'run' | 'message' | 'stop' | 'remove') => api(url + (kind === 'remove' ? '' : kind === 'stop' ? '/stop' : '/run'), {
      method: kind === 'remove' ? 'DELETE' : 'POST',
      body: JSON.stringify({ version: data.version, text: kind === 'message' ? text.trim() : undefined }),
    }),
    onSuccess: (_, kind) => {
      if (kind === 'message') setText('');
      refresh();
      if (kind === 'remove') leave({ kind: 'collection', collectionId: 'agents' });
    },
    onError: () => void q.refetch(),
  });
  const pending = tools.pending || action.isPending;
  const modelProblem = backgroundModelProblem(page.model, useObservable(app.session, session => session.instance?.providers));
  const canRun = !modelProblem && s && !s.paused && !dirty && !changed && !pending;
  const hosts = [...new Set([...(data.sites ?? []), ...settings.sites])];
  const canSave = dirty && !pending && !changed && !!page.name.trim();
  return <div className="page personal-agent-page" inert={tools.pending} onKeyDownCapture={event => {
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (canSave) void tools.save({ page, settings });
    }
  }}>
    <div className="agent-bar-row muted small personal-actions">
      <button className="btn small" onClick={() => app.navigate({ kind: 'collection', collectionId: 'agents' })}><i className="ti ti-robot" aria-hidden="true" /> Agents</button>
      <i aria-hidden="true" className="ti ti-chevron-right" />
      <span><i aria-hidden="true" className="ti ti-lock" /> Personal<span className="wide-only"> · Only you</span></span>
      <span className="spacer" />
      {!fresh && !linked && <ShareAgent read={() => ({ name: page.name, instructions: page.instructions })}
        blocked={changed ? 'Reload the saved agent first.' : pending || dirty ? 'Save the agent first.' : undefined} />}
      {data.publication && <button className="btn small" onClick={() => app.navigate({ kind: 'shared-agent', workspace: app.workspaceId!, id: data.publication!.id })}>Shared version</button>}
      {!fresh && <button className="icon-btn" title="Remove personal agent" aria-label="Remove personal agent" disabled={pending} onClick={async () => {
        if (await confirmDialog({ title: 'Remove this personal agent?', message: 'This removes the page, schedule and permissions. Previous results stay in My agent inbox.', confirmLabel: 'Remove', danger: true }))
          action.mutate('remove');
      }}><i className="ti ti-trash" aria-hidden="true" /></button>}
      {dirty && <button className="btn small primary" disabled={!canSave} onClick={() => tools.save({ page, settings })}>
        {tools.pending ? 'Saving…' : settings.enabled && !data.settings?.enabled ? 'Save and enable' : 'Save agent'}
      </button>}
    </div>
    <div className="page-title">
      <i className="page-icon ti ti-robot" aria-hidden="true" />
      <textarea rows={1} readOnly={linked} className="title-input" aria-label="Agent name" placeholder="Untitled agent" autoFocus={fresh} maxLength={240}
        onKeyDown={e => {
          if (linked || (e.key !== 'Enter' && (e.key !== 'ArrowDown' || e.shiftKey)) || e.nativeEvent.isComposing) return;
          e.preventDefault();
          const first = outline.ws.store.childrenOf(outline.pageId, null)[0];
          if (first) focusBlock(outline.key, first.id, 0);
          else insertAfterRoot(outline.key);
        }}
        value={page.name} onChange={e => setPage({ ...page, name: e.target.value.replace(/\n/g, '') })} />
    </div>
    <div className="props">
      <Property icon="power" label="Enabled"><input type="checkbox" checked={settings.enabled} onChange={e => set({ ...settings, enabled: e.target.checked })} /></Property>
      <Property icon="clock" label="Schedule"><input value={settings.schedule} placeholder="daily at 9am" onChange={e => set({ ...settings, schedule: e.target.value })} /></Property>
      <Property icon="world" label="Time zone"><input value={settings.timezone} onChange={e => set({ ...settings, timezone: e.target.value })} /></Property>
      <Property icon="cpu" label="Model"><select value={page.model} onChange={e => setPage({ ...page, model: e.target.value })}>
        {BACKGROUND_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select></Property>
      {backgroundModelInfo(page.model).provider === 'openai' && <Property icon="brain" label="Reasoning effort">
        <select value={openAIReasoning(page.reasoning)} onChange={e => setPage({ ...page, reasoning: openAIReasoning(e.target.value) })}>
          {OPENAI_REASONING.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </Property>}
      <div className="prop-row">
        <div className="prop-label"><i className="ti ti-plug-connected" aria-hidden="true" /> Tools</div>
        <button className="prop-value" aria-expanded={showTools} onClick={() => toggleTools(!showTools)}>
          {tools.count ? tools.count + ' selected' : 'Choose tools'}{settings.sites.length > 0 && ' · ' + settings.sites.length + ' sites'}
          <i aria-hidden="true" className={'ti ti-chevron-' + (showTools ? 'up' : 'down')} />
        </button>
      </div>
      {showTools && <div className="personal-tools">
        <div className="agent-bar-row">
          <a className="btn small" href="/settings/connections" target="_blank" rel="noreferrer">Manage connections <i className="ti ti-external-link" aria-hidden="true" /></a>
          <button className="btn small" onClick={reload}>Refresh tools</button>
        </div>
        {tools.picker}
        {hosts.map(site => {
          const checked = settings.sites.includes(site), available = data.sites?.includes(site);
          return <label key={site}><input type="checkbox" checked={checked} disabled={!available && !checked}
            onChange={() => set({ ...settings, sites: checked ? settings.sites.filter(s => s !== site) : [...settings.sites, site] })} /> {site} {!available && '(remove to continue)'}</label>;
        })}
        {!hosts.length && <span className="muted small">No websites allowed. The workspace owner can allow sites in Settings → Agents & API.</span>}
      </div>}
      {!linked && (['memory', 'next'] as const).map(k => <Property key={k} icon={k === 'memory' ? 'notes' : 'calendar-event'} label={k === 'memory' ? 'Memory' : 'Next run only'}>
        <textarea rows={1} maxLength={8000} placeholder="Empty" value={settings[k]} onChange={e => set({ ...settings, [k]: e.target.value })} />
      </Property>)}
    </div>
    <section className="personal-instructions" aria-label="Instructions">
      {linked ? <>
        <p className="small muted">Shared instructions · This version stays fixed until you approve an update. Only you control your tools and schedule.</p>
        <pre className="private-text">{page.instructions}</pre>
      </> : <>
      <Outliner pageId={outline.pageId} instanceKey={outline.key} workspace={outline.ws} placeholder="What should this agent do?" hang />
      <OutlinerFooter instanceKey={outline.key} />
      </>}
    </section>
    {changed && <p role="alert">This page changed. <button className="btn small" onClick={reload}>Reload saved page</button></p>}
    {modelProblem && <p role="alert">{modelProblem}</p>}
    {s?.paused && <p role="alert">Paused. Check your connections and allowed websites.</p>}
    {(tools.error || q.error || action.error) && <p role="alert">{(tools.error ?? q.error ?? action.error)?.message}</p>}
    {fresh && <p className="muted small">Save this page to find it under Agents → Personal. This agent reads the workspace and uses its AI allowance. Results are private until you publish them.</p>}
    {!fresh && s && <>
      <div className="agent-bar">
        <div className="agent-bar-row">
          <span className="muted small">{busy ? 'Working…' : s.paused ? 'Paused' : s.nextRunAt ? 'Next run · ' + new Date(s.nextRunAt).toLocaleString() : 'Runs on request'}</span>
          <span className="spacer" />
          {!linked && <AgentCopy to="workspace" read={() => ({ name: page.name, instructions: page.instructions })}
            blocked={changed ? 'Reload the saved agent first.' : pending || dirty ? 'Save the agent first.' : text ? 'Send or clear your message first.' : undefined} />}
          <button className="btn small primary" disabled={busy ? pending : !canRun} onClick={() => action.mutate(busy ? 'stop' : 'run')}>{busy ? 'Stop' : 'Run now'}</button>
        </div>
        {!linked && <form className="agent-message" onSubmit={e => { e.preventDefault(); if (canRun && text.trim()) action.mutate('message'); }}>
          <input className="input" maxLength={8000} placeholder={busy ? 'Steer this run…' : 'Message this agent…'} value={text} onChange={e => setText(e.target.value)} />
          <button className="btn small" disabled={!canRun || !text.trim()}>Send</button>
        </form>}
      </div>
      <Results key={s.instance} status={s} id={id} />
    </>}
  </div>;
}

export function AgentInbox() {
  const api = personalApi(app.me.id);
  const [selected, select] = useState('');
  const url = base();
  const q = useQuery({ queryKey: key(), queryFn: () => api<Entry[]>(url), gcTime: 0, retry: false });
  const row = q.data?.find(r => r.instance === selected);
  const status = useQuery({
    queryKey: [...key(), 'inbox', selected, row?.active], enabled: !!row, gcTime: 0, retry: false,
    refetchInterval: q => row?.active ? q.state.data?.busy || q.state.data?.pending ? 1500 : 30000 : false,
    queryFn: () => api<Status | null>(url + '/' + row!.agentId + (row!.active ? '' : '?archive=' + encodeURIComponent(selected))),
  });
  if (q.error) return <p role="alert">{q.error.message}</p>;
  if (!q.data?.length) return null;
  return <div className="agent-bar">
    <b>My agent inbox</b>
    <select className="input" aria-label="My agent inbox" value={selected} onChange={e => select(e.target.value)}>
      <option value="">Choose a personal agent…</option>
      {q.data.map((r, i) => <option key={r.instance} value={r.instance}>
        {r.name || q.data?.find(p => p.active && p.agentId === r.agentId)?.name || 'Personal agent'}{r.active ? '' : ' · Previous setup ' + (q.data!.length - i)}
      </option>)}
    </select>
    {status.error && <p role="alert">{status.error.message}</p>}
    {row && status.data?.instance === selected && <Results key={selected} status={status.data} id={row.agentId} archive={!row.active} />}
  </div>;
}

function Results({ status, id, archive }: { status: AgentStatus & { instance: string }; id: string; archive?: boolean }) {
  const api = personalApi(app.me.id);
  const [selected, select] = useState('');
  const runs = groupRuns(status.log).reverse();
  const url = base() + '/' + id + '/log?run=' + encodeURIComponent(selected) + (archive ? '&archive=' + encodeURIComponent(status.instance) : '');
  const log = useQuery({ queryKey: [...key(), 'log', status.instance, selected, status.busy], queryFn: () => api<AgentLogItem[]>(url),
    gcTime: 0, enabled: !!selected, refetchInterval: status.busy ? 2000 : false });
  if (!runs.length) return <span className="muted small">{status.busy || status.pending ? 'Working…' : 'No private results yet.'}</span>;
  return <div className="private-runs">
    <b>Private results</b>
    {runs.map(run => {
      const answer = run.steps.findLast(s => s.kind === 'assistant');
      return <div key={run.id}>
        <button className="btn small" aria-expanded={selected === run.id} onClick={() => select(selected === run.id ? '' : run.id)}>
          {new Date(run.trigger?.at ?? run.steps[0].at).toLocaleString()} · {run.trigger?.source ?? 'Run'}
        </button>
        {selected !== run.id ? <div className="muted small">{(answer?.error || answer?.text || '').slice(0, 160)}</div> :
          log.error ? <p role="alert">{log.error.message}</p> : !log.data ? 'Loading…' : <Answer items={log.data} />}
      </div>;
    })}
  </div>;
}

function Answer({ items }: { items: AgentLogItem[] }) {
  const answer = items.findLast(s => s.kind === 'assistant');
  const [draft, edit] = useState<string | null>(null);
  const [destination, choose] = useState('');
  const ws = app.ws, user = app.me.id;
  const publish = async () => {
    if (!draft?.trim() || !destination || !await confirmDialog({ title: 'Share this text with the workspace?', message: 'Everyone with workspace access can read it, including connected agents.', confirmLabel: 'Publish' })) return;
    if (ws !== app.ws || user !== app.me.id || ws.readOnly) return;
    const page = destination === 'journal' ? ws.journal(todayIso(), user) : app.store.page(destination.slice(5));
    if (!page || page.deleted) return app.toast({ title: 'Choose an available page.' });
    ws.createBlock({ pageId: page.id }, { text: draft });
    edit(null);
    app.toast({ title: 'Published to ' + ws.pageTitle(page), kind: 'success' });
  };
  return <>
    <pre className="private-text">{answer?.error || answer?.text || 'No answer yet.'}</pre>
    {answer?.text && !answer.error && (draft === null ?
      <button className="btn small" onClick={() => edit(answer.text)}>Publish to…</button> :
      <div className="connection-grants">
        <label className="field">Review the text to share<textarea className="input" rows={5} value={draft} onChange={e => edit(e.target.value)} /></label>
        <select className="input" aria-label="Destination" value={destination} onChange={e => choose(e.target.value)}>
          <option value="">Choose a workspace page…</option>
          <option value="journal">Today’s journal · shared workspace</option>
          {app.store.livePages().filter(p => !p.journalDate).map(p => <option key={p.id} value={'page:' + p.id}>{ws.pageTitle(p)}</option>)}
        </select>
        <div className="agent-bar-row"><button className="btn primary small" disabled={!destination || !draft.trim()} onClick={publish}>Publish to workspace</button>
          <button className="btn small" onClick={() => edit(null)}>Cancel</button></div>
      </div>)}
    <details><summary>Private run log</summary><pre className="private-text">{JSON.stringify(items, null, 2)}</pre></details>
  </>;
}
