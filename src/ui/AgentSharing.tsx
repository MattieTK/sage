import { useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentShare, ShareAction, SharePolicy, ShareRole, ShareSummary, ShareText } from '../../shared/agent-sharing';
import type { Member } from '../../shared/types';
import { app } from '../client/app';
import { personalApi, useOnline } from '../client/network';
import { useObservable } from '../client/observable';
import { routeToPath } from '../client/url';
import { confirmDialog } from './Dialogs';
import { TeamAgent } from './TeamAgent';
import { InstallAgent } from './InstallAgent';

const names = { view: 'View', run: 'Run', edit: 'Edit', owner: 'Owner' };
const roles: ShareRole[] = ['view', 'run', 'edit'];
const list = () => app.navigate({ kind: 'collection', collectionId: 'agents' });
const route = (id: string, workspace = app.workspaceId!) => ({ kind: 'shared-agent' as const, id, workspace });
const endpoint = (workspace: string) => '/api/workspaces/' + workspace + '/agent-shares';
const queryKey = (user: string, workspace: string) => ['agent-shares', user, workspace];
const memberName = (members: Member[], id: string) => {
  const person = members.find(m => m.id === id);
  return person ? person.name + (person.handle ? ' @' + person.handle : '') : id;
};

// Keep share metadata out of the workspace store. A collapsed sidebar never fetches instructions.
export function SharedAgents({ sidebar = false }: { sidebar?: boolean }) {
  const user = app.me.id, workspace = app.workspaceId!;
  const online = useOnline();
  const members = useObservable(app.sync, s => s.members);
  const active = app.activePanel?.route;
  const q = useQuery({
    queryKey: queryKey(user, workspace),
    queryFn: ({ signal }) => personalApi(user)<ShareSummary[]>(endpoint(workspace), { signal }),
    enabled: !!workspace && !app.isLocal() && online, staleTime: 10_000, gcTime: 0, retry: false,
    refetchInterval: 30_000,
  });
  if (app.isLocal() || !workspace) return null;
  if (!online || q.error) return sidebar ? null : <p className="small muted">
    {!online ? 'Go online to see shared agents.' : <>Couldn’t load shared agents. <button className="btn small" onClick={() => q.refetch()}>Retry</button></>}
  </p>;
  if (!q.data?.length) return null;
  return <div className={sidebar ? '' : 'personal-pages'}>
    {!sidebar && <div className="row-flex agent-section"><h4>Shared agents</h4></div>}
    {q.data.map(a => <button key={a.id} type="button"
      className={sidebar ? 'nav-item' + (active?.kind === 'shared-agent' && active.id === a.id ? ' active' : '') : 'personal-page-link'}
      onClick={() => app.navigate(route(a.id))}>
      {sidebar && <span className="caret-btn empty" />}
      <i className="ti ti-user-share" aria-hidden="true" />
      <span className="label">{a.name}</span>
      {!sidebar && <span className="muted small">{a.transfer === user ? 'Ownership offered' : a.owner === user ? 'Owner' : names[a.role] + ' · ' + memberName(members, a.owner)}</span>}
    </button>)}
  </div>;
}

export function SharedAgentPage({ workspace, id }: { workspace: string; id: string }) {
  const user = app.me.id;
  const online = useOnline();
  const destination = useObservable(app.session, s => s.workspaces.find(w => w.id === workspace && !w.local));
  const current = workspace === app.workspaceId && !app.isLocal();
  const q = useQuery({
    queryKey: [...queryKey(user, workspace), id],
    queryFn: ({ signal }) => personalApi(user)<AgentShare | null>(endpoint(workspace) + '/' + id, { signal }),
    enabled: current && online, gcTime: 0, retry: false, refetchInterval: q => q.state.data === null ? false : 30_000,
  });
  const open = async () => {
    try {
      await app.openWorkspace(workspace);
      if (app.workspaceId === workspace && user === app.me.id) app.navigate(route(id));
    } catch { app.toast({ kind: 'error', title: 'Couldn’t open that workspace. Try again.' }); }
  };
  return <div className="page shared-agent-page">
    <button type="button" className="btn small ghost" onClick={list}><i className="ti ti-robot" aria-hidden="true" /> Agents</button>
    {!online ? <p>Go online to check access to this shared agent.</p>
      : !current && destination ? <p><button className="btn" onClick={open}>Open in {destination.name}</button></p>
      : q.data === null ? <p role="status">This shared agent has been retired.</p>
      : !current || q.error ? <p role="alert">This shared agent is unavailable. Check your account and access.
        {current && <> <button className="btn small" onClick={() => q.refetch()}>Retry</button></>}</p>
      : !q.data ? <p role="status">Checking access…</p>
      : <Publication publication={q.data} />}
  </div>;
}

function useSaveShare(done: (id: string) => void) {
  // Bind the whole review, including any confirmation step, to one person and workspace.
  const [{ workspace, user, ws }] = useState(() => ({ workspace: app.workspaceId!, user: app.me.id, ws: app.ws }));
  const current = () => workspace === app.workspaceId && user === app.me.id && ws === app.ws;
  const client = useQueryClient();
  const invalidate = () => client.invalidateQueries({ queryKey: queryKey(user, workspace) });
  return useMutation({
    gcTime: 0, retry: false, networkMode: 'always',
    mutationFn: (request: ShareAction) => {
      if (!current() || ws.readOnly) throw new Error('Your account, workspace or permissions changed. Reopen the agent.');
      return personalApi(user)<{ id: string }>(endpoint(workspace), { method: 'POST', body: JSON.stringify(request) });
    },
    onSuccess: ({ id }, request) => {
      if (!current()) return;
      const key = queryKey(user, workspace);
      // The detail may still be open in another panel when an owner retires
      // this agent. Clear the text there without fetching a retired record.
      if (request.action === 'retire') {
        const detail = [...key, id];
        void client.cancelQueries({ queryKey: detail });
        client.setQueryData(detail, null);
      } else if (request.action !== 'create') {
        void client.invalidateQueries({ queryKey: [...key, id] });
      }
      void client.invalidateQueries({ queryKey: key, exact: true });
      void client.invalidateQueries({ queryKey: ['subscriptions', user, workspace] });
      done(id);
    },
    onError: () => { void invalidate(); },
  });
}

function Publication({ publication: a }: { publication: AgentShare }) {
  const [review, setReview] = useState<{ mode: 'edit' | 'access'; snapshot: AgentShare }>();
  const members = useObservable(app.sync, s => s.members);
  const readOnly = useObservable(app.readOnly);
  // A periodic refresh may deliver a new definition while someone is about to
  // approve a schedule. Require a fresh review before offering either install.
  const [reviewed, markReviewed] = useState(a.revision);
  const [heir, choose] = useState('');
  const [link, showLink] = useState('');
  const copyLink = async () => {
    const url = new URL(routeToPath(route(a.id)), location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      app.toast({ title: 'Link copied', message: 'Only people with access can open it.' });
    } catch { showLink(url); }
  };
  const owner = a.role === 'owner' && !readOnly;
  const managers = members.filter(m => !m.isAgent && m.id !== a.owner && m.role !== 'reader' &&
    (a.policy?.general || a.policy?.grants.some(g => g.user === m.id)));
  const save = useSaveShare(() => {
    choose('');
    app.toast({ title: 'Shared agent updated', kind: 'success' });
  });
  const expected = { id: a.id, version: a.version };
  const retire = async () => {
    if (await confirmDialog({ title: 'Retire this shared agent?', message: 'Everyone will lose access and linked agents will stop running. People may keep text and past results. Your original agent stays unchanged.', confirmLabel: 'Retire', danger: true }))
      save.mutate({ ...expected, action: 'retire' }, { onSuccess: list });
  };
  return <>
    <h1>{a.name}</h1>
    <p className="muted small">{owner
      ? <>You own this agent · {a.general ? 'Everyone in this workspace · ' + names[a.general] : a.policy?.grants.length ? 'Specific people' : 'Only me'}</>
      : <>Owner · {memberName(members, a.owner)} · {names[a.role]} access</>}</p>
    <div className="agent-bar-row">
      <button className="btn small" onClick={copyLink}><i className="ti ti-link" aria-hidden="true" /> Copy link</button>
      {owner && <button className="btn small" disabled={save.isPending} onClick={() => setReview({ mode: 'access', snapshot: a })}>Manage access</button>}
      {(owner || (!readOnly && a.role === 'edit')) && <button className="btn small" disabled={save.isPending} onClick={() => setReview({ mode: 'edit', snapshot: a })}>
        {owner ? 'Edit instructions' : 'Suggest changes'}
      </button>}
    </div>
    {link && <label className="field">Link for people with access<input className="input" readOnly value={link} onFocus={e => e.target.select()} /></label>}
    <h3>Published instructions</h3>
    <pre className="private-text" key={a.revision} tabIndex={0}>{a.instructions}</pre>
    {reviewed !== a.revision && !readOnly && a.role !== 'view' ? <div className="agent-bar">
      <span role="status">The published instructions changed while this page was open. Review the new version above before setting up runs.</span>
      <div><button className="btn small" onClick={() => markReviewed(a.revision)}>I’ve reviewed this version</button></div>
    </div> : <>
      {!readOnly && a.role !== 'view' && <InstallAgent publication={a} close={() => setReview(undefined)} />}
      {a.general && <TeamAgent publication={a} />}
    </>}
    {save.error && <p role="alert">{save.error.message}</p>}
    <div inert={save.isPending}>
      {a.transfer === app.me.id && !readOnly && <div className="agent-bar">
        <b>Ownership offered</b>
        <span>You’ll manage access and future versions. Everyone will need to approve their own runs again. Private results and credentials stay with each person.</span>
        <div className="agent-bar-row">
          <button className="btn small primary" onClick={() => save.mutate({ ...expected, action: 'accept' })}>Accept ownership</button>
          <button className="btn small" onClick={() => save.mutate({ ...expected, action: 'decline' })}>Decline</button>
        </div>
      </div>}
      {owner && <>
        {!!a.proposals?.length && <h3>Suggested changes</h3>}
        {a.proposals?.map(p => <details className="agent-bar" key={p.id}>
          <summary>{p.name} · {memberName(members, p.author)}</summary>
          <pre className="private-text" tabIndex={0}>{p.instructions}</pre>
          <p className="small">Publishing replaces the name and instructions above and closes all suggestions and ownership offers. People choose when to accept this version.</p>
          <div className="agent-bar-row">
            <button className="btn small primary" onClick={() => save.mutate({ ...expected, action: 'approve', proposal: p.id })}>Approve and publish</button>
            <button className="btn small" onClick={() => save.mutate({ ...expected, action: 'reject', proposal: p.id })}>Reject</button>
          </div>
        </details>)}
        <details className="agent-bar">
          <summary>Ownership and retirement</summary>
          {a.transfer ? <div className="agent-bar-row">
            <span>Offered to {memberName(members, a.transfer)}</span>
            <button className="btn small" onClick={() => save.mutate({ ...expected, action: 'transfer', user: null })}>Cancel offer</button>
          </div> : managers.length ? <>
            <p className="small">If they accept, you keep only the workspace’s general access. Everyone must approve their runs again. Your original agent stays yours.</p>
            <label className="field">New owner<select className="input" value={heir} onChange={e => choose(e.target.value)}>
              <option value="">Choose a person…</option>
              {managers.map(m => <option key={m.id} value={m.id}>{memberName(members, m.id)}</option>)}
            </select></label>
            <button className="btn small" disabled={!managers.some(m => m.id === heir)} onClick={() => save.mutate({ ...expected, action: 'transfer', user: heir })}>Offer ownership</button>
          </> : <p className="small">To offer ownership, first share this agent with someone who can write in this workspace.</p>}
          <p><button className="btn small danger" onClick={retire}>Retire shared agent</button></p>
        </details>
      </>}
    </div>
    {review && !readOnly && (owner || (review.mode === 'edit' && a.role === 'edit')) && <ShareDialog
      initial={review.snapshot} mode={review.mode} publication={review.snapshot} changed={review.snapshot.version !== a.version}
      close={() => setReview(undefined)} />}
  </>;
}

export function ShareAgent({ read, blocked }: { read: () => ShareText; blocked?: string }) {
  const [initial, review] = useState<ShareText>();
  return <>
    <button type="button" className="btn small" title={blocked} disabled={!!blocked} onClick={() => review(read())}>
      <i className="ti ti-user-share" aria-hidden="true" /> Share
    </button>
    {initial && <ShareDialog initial={initial} mode="create" close={() => review(undefined)} />}
  </>;
}

function ShareDialog({ initial, publication, mode, close, changed }: {
  initial: ShareText; publication?: AgentShare; mode: 'create' | 'access' | 'edit'; close: () => void; changed?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const [name, rename] = useState(initial.name);
  const [instructions, edit] = useState(initial.instructions);
  const [policy, setPolicy] = useState<SharePolicy>(publication?.policy ?? { general: null, grants: [] });
  const [scope, setScope] = useState(policy.general ? 'everyone' : policy.grants.length || !publication ? 'specific' : 'private');
  const save = useSaveShare(id => {
    if (!ref.current?.open) return;
    close();
    if (!publication) app.navigate(route(id));
    else app.toast({ kind: 'success', title: mode === 'access' ? 'Access updated' : publication.role === 'owner' ? 'New version published' : 'Suggestion sent to the owner' });
  });
  const title = mode === 'create' ? 'Share agent' : mode === 'access' ? 'Manage access' : publication?.role === 'owner' ? 'Edit instructions' : 'Suggest changes';
  const valid = (mode === 'access' || (name.trim() && name.length <= 240 && instructions.trim() && instructions.length <= 128000))
    && (mode === 'edit' || scope !== 'specific' || policy.grants.length > 0);
  function submit() {
    // Never spread a page or a server response into a publication.
    if (!publication) return save.mutate({ action: 'create', name, instructions, policy });
    const expected = { id: publication.id, version: publication.version };
    if (mode === 'access') return save.mutate({ ...expected, action: 'access', policy });
    save.mutate({ ...expected, action: publication.role === 'owner' ? 'publish' : 'propose', name, instructions });
  }
  return <dialog ref={ref} className="agent-copy agent-sharing" aria-label={title}
    onCancel={e => save.isPending ? e.preventDefault() : close()} onKeyDown={e => e.stopPropagation()}>
    <div className="modal-head"><i className="ti ti-user-share" aria-hidden="true" />{title}</div>
    <div className="modal-body dialog-message" inert={save.isPending}>
      {mode !== 'access' && <>
        <p>{!publication ? 'Review the name and instructions. Remove private details. This creates a separate version without your schedule, connections, memory or history.'
          : publication.role === 'owner' ? 'People can review this version before updating their own runs.'
          : 'The owner can review and publish your suggestion. Remove private details first.'}</p>
        <label className="field">Name<input className="input" value={name} maxLength={240} onChange={e => rename(e.target.value)} /></label>
        <label className="field">Instructions<textarea className="input mono" rows={6} value={instructions} maxLength={128000} onChange={e => edit(e.target.value)} /></label>
        {(name.length > 240 || instructions.length > 128000) && <p role="alert">Use up to 240 characters for the name and 128,000 for the instructions.</p>}
      </>}
      {mode !== 'edit' && <SharingAccess scope={scope} setScope={setScope} policy={policy} setPolicy={setPolicy} />}
      {publication?.role === 'owner' && mode === 'edit' && (!!publication.proposals?.length || publication.transfer) &&
        <p className="small">Publishing closes all open suggestions and ownership offers.</p>}
      {mode === 'access' && publication?.transfer && <p className="small">Saving access cancels the pending ownership offer.</p>}
      {mode === 'access' && publication?.general && !policy.general && <p className="small">This stops any workspace job. Its previously shared results may already have been read.</p>}
      {changed && <p role="alert">This agent changed. Reopen the dialog to review its latest version.</p>}
      {save.error && <p role="alert">{save.error.message}</p>}
    </div>
    <div className="modal-foot">
      <button className="btn" disabled={save.isPending} onClick={close}>Cancel</button>
      <button className="btn primary" disabled={!valid || changed || save.isPending} onClick={submit}>
        {save.isPending ? 'Saving…' : !publication ? 'Publish' : mode === 'access' ? 'Save access' : publication.role === 'owner' ? 'Publish version' : 'Send suggestion'}
      </button>
    </div>
  </dialog>;
}

function SharingAccess({ policy, setPolicy, scope, setScope }: {
  policy: SharePolicy; setPolicy: (p: SharePolicy) => void; scope: string; setScope: (s: string) => void;
}) {
  const members = useObservable(app.sync, s => s.members);
  const others = members.filter(m => m.id !== app.me.id && !m.isAgent && !policy.grants.some(g => g.user === m.id));
  const change = (user: string, role?: ShareRole) => {
    const grants = policy.grants.filter(g => g.user !== user);
    if (role && policy.grants.some(g => g.user === user)) {
      setPolicy({ ...policy, grants: policy.grants.map(g => g.user === user ? { user, role } : g) });
    } else {
      if (role) grants.push({ user, role });
      setPolicy({ ...policy, grants });
    }
  };
  const options = roles.map(role => <option key={role} value={role}>{names[role]}</option>);
  return <>
    <label className="field">General access
      <select className="input" value={scope} onChange={e => {
        const value = e.target.value;
        setScope(value);
        setPolicy({ general: value === 'everyone' ? 'view' : null, grants: value === 'private' ? [] : policy.grants });
      }}>
        <option value="private">Only me</option>
        <option value="specific">Specific people</option>
        <option value="everyone">Everyone in this workspace</option>
      </select>
    </label>
    {policy.general && <label className="field">Workspace access
      <select className="input" value={policy.general} onChange={e => setPolicy({ ...policy, general: e.target.value as ShareRole })}>{options}</select>
    </label>}
    {scope === 'private' ? <p className="muted small">Only you will have access. Other people’s linked agents will stop. People may keep text and results they’ve already seen.</p> : <>
      <p className="muted small">View lets people read the instructions. Run adds private runs with their own tools. Edit adds suggestions for your approval. Workspace readers can only view.</p>
      <label className="field">Add a person
        <select className="input" value="" disabled={!others.length} onChange={e => { if (e.target.value) change(e.target.value, 'view'); }}>
          <option value="">{others.length ? 'Choose a workspace member…' : 'No other members available'}</option>
          {others.map(m => <option key={m.id} value={m.id}>{memberName(members, m.id)}</option>)}
        </select>
      </label>
      {policy.grants.map(g => {
        const reader = members.find(m => m.id === g.user)?.role === 'reader';
        const fallback = reader && policy.general ? 'view' : policy.general;
        const label = memberName(members, g.user);
        const effective = fallback && roles.indexOf(fallback) >= roles.indexOf(g.role) ? fallback : g.role;
        return <div className="shared-agent-grant" key={g.user}>
          <span>{label}
            {fallback && <span className="small muted"> · Effective {names[effective]} · Removing keeps {names[fallback]}</span>}
          </span>
          <select className="input" aria-label={'Access for ' + label} value={g.role} onChange={e => change(g.user, e.target.value as ShareRole)}>
            {reader ? options.slice(0, 1) : options}
          </select>
          <button className="icon-btn" aria-label={'Remove ' + label} onClick={() => change(g.user)}><i aria-hidden="true" className="ti ti-x" /></button>
        </div>;
      })}
      {scope === 'specific' && !policy.grants.length && <p className="small muted">Choose at least one person or change general access.</p>}
    </>}
  </>;
}
