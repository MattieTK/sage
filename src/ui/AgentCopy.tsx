import { useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { personalCopy, workspaceCopy, type CopyText } from '../client/agent-copy';
import { app } from '../client/app';
import { personalApi } from '../client/network';
import { personalKey } from './PersonalPages';

type Destination = 'personal' | 'workspace';

export function AgentCopy({ to, read, blocked }: { to: Destination; read: () => CopyText; blocked?: string }) {
  const [review, setReview] = useState<CopyText>();
  return <>
    <button type="button" className="btn small ghost" disabled={!!blocked} title={blocked} onClick={() => setReview(read())}>
      <i aria-hidden="true" className={'ti ' + (to === 'personal' ? 'ti-lock' : 'ti-users')} />
      {to === 'personal' ? 'Make personal copy' : 'Copy to workspace'}
    </button>
    {review && <CopyDialog to={to} initial={review} close={() => setReview(undefined)} />}
  </>;
}

function CopyDialog({ to, initial, close }: { to: Destination; initial: CopyText; close: () => void }) {
  const shared = to === 'workspace';
  const title = shared ? 'Create workspace copy' : 'Create personal copy';
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  // Keep the exact review and destination even if a sync or account change
  // happens while the dialog is open. A retry uses the same private id.
  const [target] = useState(() => ({
    ws: app.ws, user: app.me.id, workspace: app.workspaceId, label: app.sync.get().workspaceName,
    id: crypto.randomUUID(), queryKey: personalKey(),
  }));
  const [name, rename] = useState(initial.name);
  const [instructions, edit] = useState(initial.instructions);
  const qc = useQueryClient();
  const current = () => target.ws === app.ws && target.workspace === app.workspaceId && target.user === app.me.id && !app.ws.readOnly;
  const copy = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      if (!current()) throw new Error('Your workspace or access changed. Reopen the agent and try again.');
      if (shared) return workspaceCopy(target.ws, { name, instructions });
      const path = '/api/workspaces/' + target.workspace + '/connection-grants?target=agent%3A' + target.id;
      await personalApi(target.user)(path, { method: 'PUT', body: JSON.stringify(personalCopy({ name, instructions })) });
      return target.id;
    },
    onSettled: () => {
      if (!shared) void qc.invalidateQueries({ queryKey: target.queryKey });
    },
    onSuccess: id => {
      if (!current() || !ref.current?.open) return;
      close();
      if (shared) app.openPage(id);
      else app.navigate({ kind: 'personal-agent', id });
    },
  });
  const valid = name.trim() && name.length <= 240 && instructions.trim() && instructions.length <= 128000;
  return <dialog ref={ref} className="agent-copy" aria-label={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => copy.isPending ? e.preventDefault() : close()}>
    <div className="modal-head">{title}</div>
    <div className="modal-body dialog-message">
      <p>{shared
        ? <>Everyone in <strong>{target.label || 'this workspace'}</strong> and connected agents can read the copy. Members with write access can edit and run it. Remove private details first. Synced copies can’t be recalled.</>
        : 'Only you can see this copy. The original stays shared and its schedule stays unchanged.'}</p>
      <label className="field">Name<input className="input" value={name} maxLength={240} readOnly={copy.isPending} onChange={e => rename(e.target.value)} /></label>
      <label className="field">Instructions<textarea className="input mono" rows={7} value={instructions} readOnly={copy.isPending} onChange={e => edit(e.target.value)} /></label>
      <p className="muted small">Only this name and these instructions are copied. The new Sage agent starts off with no schedule, connections, memory or run history.</p>
      {(name.length > 240 || instructions.length > 128000) && <p role="alert">Use up to 240 characters for the name and 128,000 for the instructions.</p>}
      {copy.error && <p role="alert" className="dialog-error">{copy.error.message}</p>}
    </div>
    <div className="modal-foot">
      <button type="button" className="btn" disabled={copy.isPending} onClick={close}>Cancel</button>
      <button type="button" className="btn primary" disabled={!valid || copy.isPending} onClick={() => copy.mutate()}>
        {copy.isPending ? 'Copying…' : title}
      </button>
    </div>
  </dialog>;
}
