// Invitations to other people's workspaces. Nothing is shared either way until they're accepted: the
// workspace isn't in this person's list, and whoever invited them can't tell whether they use Sage.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { app } from '../client/app';
import { api, ApiError } from '../client/network';
import { useObservable } from '../client/observable';
import { cx, timeAgo } from './util';

interface Invitation {
  id: string;
  workspace: string;
  role: 'admin' | 'member' | 'reader';
  created: number;
  from: { name: string; email: string | null } | null;
}

const CAN: Record<Invitation['role'], string> = {
  admin: 'You could edit everything and manage who has access.',
  member: 'You could read and edit everything.',
  reader: 'You could read everything, but not edit.',
};

/** the signed-in person's unanswered invitations; looked up again when they come back to the tab */
function useInvitations() {
  const user = useObservable(app.session, (s) => s.user?.id);
  const signedIn = useObservable(app.accountState) === 'ok';
  return useQuery({
    queryKey: ['invitations', user],
    queryFn: () => api<Invitation[]>('/api/me/invitations'),
    enabled: signedIn && !!user,
    staleTime: 60_000,
  });
}

/** in the sidebar only while something is waiting */
export function InvitationsButton({ active }: { active: boolean }) {
  const count = useInvitations().data?.length;
  if (!count) return null;
  return (
    <button type="button" className={cx('nav-item', active && 'active')} data-tip={`Invitations (${count})`} onClick={() => app.navigate({ kind: 'settings', tab: 'account' })}>
      <i aria-hidden="true" className="ti ti-mail" />
      <span className="label">Invitations</span>
      <span className="count">{count}</span>
    </button>
  );
}

/** Settings → Account: who invites you to what, and your answer */
export function Invitations() {
  const { data } = useInvitations();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['invitations'] });
  const answer = useMutation({
    mutationFn: (v: { invitation: Invitation; accept: boolean }) => api<{ id: string; name: string }>(`/api/me/invitations/${v.invitation.id}`, { method: v.accept ? 'POST' : 'DELETE' }),
    onSuccess: async (joined, v) => {
      if (v.accept) {
        await app.refreshAccount();
        app.toast({ title: `You joined ${joined.name}`, kind: 'success', ttl: 8000, action: { label: 'Open', run: () => void app.openWorkspace(joined.id) } });
      } else app.toast({ title: 'Invitation declined', message: 'The person who sent it isn’t told.', ttl: 4000 });
      await refresh();
    },
    onError: (e) => {
      app.toast({ title: 'That didn’t work', message: e.message, kind: 'error' });
      // withdrawn, or answered on another device
      if (e instanceof ApiError && e.code === 'invitation_gone') void refresh();
    },
  });
  if (!data?.length) return null;
  return (
    <div className="field" role="group" aria-labelledby="invitations-label">
      <label id="invitations-label">Invitations</label>
      <div className="card-list">
        {data.map((i) => (
          <div key={i.id}>
            <i aria-hidden="true" className="ti ti-mail" />
            <div className="grow" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <div><b>{i.workspace}</b></div>
              <div className="muted small">
                From {i.from ? <>{i.from.name}{i.from.email && ` (${i.from.email})`}</> : 'someone who has left Sage'} · {timeAgo(i.created)}
              </div>
              <div className="muted small">{CAN[i.role]}</div>
            </div>
            <button className="btn small" disabled={answer.isPending} aria-label={`Decline the invitation to ${i.workspace}`} onClick={() => answer.mutate({ invitation: i, accept: false })}>Decline</button>
            <button className="btn small primary" disabled={answer.isPending} aria-label={`Accept the invitation to ${i.workspace}`} onClick={() => answer.mutate({ invitation: i, accept: true })}>Accept</button>
          </div>
        ))}
      </div>
      <p className="muted small">If you accept, the people in that workspace see your name and email. Until then, nobody there can tell you use Sage.</p>
    </div>
  );
}
