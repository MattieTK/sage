import { useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { backgroundModelInfo, backgroundModelProblem } from '../../shared/agents';
import { app } from '../client/app';
import { isNarrow } from '../client/media';
import { ApiError, personalApi, useOnline } from '../client/network';
import { personalBase, personalKey, usePersonalPages, type PersonalEntry } from './PersonalPages';

export function ChatHandoff({ disabled }: { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="btn small" disabled={disabled} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <i aria-hidden="true" className="ti ti-robot" /> Run in background
    </button>
    {open && <HandoffDialog close={() => setOpen(false)} />}
  </>;
}

function HandoffDialog({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  // Pin the draft, account and workspace to this confirmation. Retrying an
  // uncertain submission in the same dialog reuses the same Pi operation.
  const [request] = useState(() => ({
    draft: app.agentDraft.get(), ws: app.ws, user: app.me.id, base: personalBase(), key: personalKey(), id: crypto.randomUUID(),
  }));
  const text = request.draft.text.trim();
  const current = () => request.ws === app.ws && request.user === app.me.id && request.base === personalBase() && !app.readOnly.get();
  const online = useOnline();
  const client = useQueryClient();
  const pages = usePersonalPages();
  const agents = pages.data?.filter(p => p.active && p.version && !p.linked) ?? [];
  const [version, select] = useState('');
  const target = agents.find(p => p.version === version);
  const unavailable = target && backgroundModelProblem(target.model, app.session.get().instance?.providers);
  const view = (id: string) => {
    if (!current()) return;
    close();
    if (isNarrow()) app.ui.update({ aiOpen: false });
    app.navigate({ kind: 'personal-agent', id });
  };
  const send = useMutation({
    gcTime: 0, retry: false, networkMode: 'always',
    mutationFn: async (agent: PersonalEntry) => {
      await app.flush();
      if (!current() || !ref.current?.open || app.agentDraft.get() !== request.draft || request.draft.selection)
        throw new Error('The draft or workspace changed. Review your message again.');
      const api = personalApi(request.user);
      const receipt = await api<{ operationId: string }>(request.base + '/' + agent.agentId + '/run', {
        method: 'POST', body: JSON.stringify({ version: agent.version, text, chatRequestId: request.id }),
      });
      if (!receipt?.operationId) throw new Error('Sage didn’t confirm the request.');
    },
    onError: error => {
      if (error instanceof ApiError && error.status === 409 && current()) void pages.refetch();
    },
    onSuccess: (_, agent) => {
      if (!current()) return;
      void client.invalidateQueries({ queryKey: request.key });
      if (app.agentDraft.get() === request.draft) app.agentDraft.set({ text: '' });
      close();
      app.toast({ title: 'Sent to ' + agent.name, message: 'You can close Sage. Find the answer in Private results.', kind: 'success',
        ttl: 8000, action: { label: 'Open agent', run: () => view(agent.agentId) } });
    },
  });
  const tooLong = text.length > 8000;
  const refused = send.error instanceof ApiError && ['model_unavailable', 'ai_quota'].includes(send.error.code);
  return <dialog ref={ref} className="agent-handoff" aria-label="Run in background"
    onCancel={e => send.isPending ? e.preventDefault() : close()} onKeyDown={e => e.stopPropagation()}>
    <div className="modal-head"><i aria-hidden="true" className="ti ti-lock" /> Run in background</div>
    <div className="modal-body dialog-message">
      {pages.error ? <p role="alert">Couldn’t load personal agents. <button className="btn small" onClick={() => pages.refetch()}>Retry</button></p>
        : pages.isPending ? <p role="status">Loading personal agents…</p>
        : !agents.length ? <>
          <p>Create a personal agent to work while Sage is closed. You can leave its schedule off. Your draft stays in chat.</p>
          <button className="btn small" onClick={() => view('new')}>New personal agent</button>
        </> : <>
          <label className="field">Personal agent
            <select className="input" value={target?.version ?? ''} disabled={send.isPending} onChange={e => { select(e.target.value); send.reset(); }}>
              <option value="">Choose an agent…</option>
              {agents.map(p => <option key={p.instance} value={p.version}>{p.name}</option>)}
            </select>
            {target && <span className="muted small">{backgroundModelInfo(target.model).label}</span>}
          </label>
          <p>Only this message goes to the agent. Your chat history stays here.</p>
          <div className="private-text" tabIndex={0}>{text}</div>
          <p className="muted small">The agent uses its own instructions, history and approved tools, including any external actions. It can read synced notes and uses the workspace’s AI allowance. Results are private.</p>
          {target?.hasNext && <p>This run will use the agent’s “Next run only” note.</p>}
          {unavailable && <p role="alert">{unavailable}</p>}
          {target && <button className="btn small" disabled={send.isPending} onClick={() => view(target.agentId)}>Review agent</button>}
          {tooLong && <p role="alert">Shorten your message to 8,000 characters or fewer.</p>}
          {send.error && <p role="alert">{send.error.message}{!refused && ' Check Private results before sending a new request.'}</p>}
          {!online && <p role="status">You’re offline. Try again when connected.</p>}
        </>}
    </div>
    <div className="modal-foot">
      <button className="btn" disabled={send.isPending} onClick={close}>Cancel</button>
      {!pages.error && agents.length > 0 && <button className="btn primary" disabled={!target || !!unavailable || !online || !text || tooLong || send.isPending}
        onClick={() => target && send.mutate(target)}>{send.isPending ? 'Sending…' : 'Run in background'}</button>}
    </div>
  </dialog>;
}
