// Signing in, in the Android app. The app's own first screen has already said what Sage is and which server this is.
import type { LoginMethod } from '../client/app';
import { HostedTerms } from '../ui/HostedTerms';
import { Landscape } from './Landscape';
import { chooseServer } from './bridge';

interface Props {
  state: 'unknown' | 'ok' | 'required' | 'offline';
  methods: LoginMethod[] | null;
  /** app store reviewers can sign in here */
  review: boolean;
  busy: string | null;
  error: string | null;
  signIn: (method?: string) => void;
  withoutAccount: () => void;
}

export function AppGate({ state, methods, review, busy, error, signIn, withoutAccount }: Props) {
  const icon = (name: string) => <i aria-hidden="true" className={'ti ' + name} />;
  if (state !== 'required' && state !== 'offline') return <div className="app-gate" aria-busy="true"><Landscape /></div>;
  const offline = state === 'offline';
  return (
    <div className="app-gate">
      <Landscape />
      <div className="app-gate-words">
        <h1>{offline ? 'You’re offline' : <>Your notes, <em>wherever you are.</em></>}</h1>
        <p>{offline ? 'This phone has no copy of your workspaces yet. Connect once, and they’ll open without a network from then on.' : 'Sign in to sync with your other devices. You’ll go to your browser and come straight back.'}</p>
      </div>
      <div className="app-gate-actions">
        {error && <p className="app-gate-error" role="alert">{error}</p>}
        {offline ? (
          <button className="app-btn primary" onClick={() => location.reload()}>{icon('ti-refresh')} Try again</button>
        ) : (
          // behind Cloudflare Access the methods can't be read until someone is through it, and Access is the way in
          (methods?.length ? methods : [{ id: '', label: '', icon: 'ti-login-2' }]).map((m) => (
            <button key={m.id} className="app-btn primary" disabled={!!busy} onClick={() => signIn(m.id || undefined)}>
              {icon(busy && busy !== 'local' ? 'ti-loader-2 spin' : m.icon)} {m.label ? `Continue with ${m.label}` : 'Sign in'}
            </button>
          ))
        )}
        <button className="app-btn" disabled={!!busy} onClick={withoutAccount}>Use without an account</button>
        <button className="app-btn quiet" onClick={chooseServer}>{location.host} · Change server</button>
        {!offline && <HostedTerms signIn />}
        {!offline && review && <button className="app-gate-review" disabled={!!busy} onClick={() => signIn('review')}>App store reviewer sign-in</button>}
      </div>
    </div>
  );
}
