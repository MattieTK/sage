import { HostedTerms } from './HostedTerms';
import { InstanceSettings } from './InstanceSettings';
import { SharedAgents } from './AgentSharing';
import { PersonalPages } from './PersonalPages';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from '@tanstack/react-form';
import { app, type AccountFootprint, type LinkOffer } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { AgentInbox } from './PersonalAgent';
import { ConnectionsTab } from './Connections';
import { PluginsTab, Review } from './PluginsTab';
import { WORKSPACE_CSS, codeHash, pluginHost, workspaceCss } from '../plugins/host';
import { Invitations } from './Invitations';
import { SEED_SETS, eraseWorkspace, removeStarterContent, seedWorkspace, starterContent } from '../../shared/seed';
import { AI_KEY, AI_MODEL, AI_REASONING, anthropicKeySlot, openAIKeySlot } from '../ai/config';
import { MODELS, OPENAI_REASONING, modelInfo, openAIReasoning, type ModelInfo } from '../../shared/models';
import { cx, timeAgo, MOD, ALT, isMac, composing } from './util';
import { exportWorkspace, copyText, signOut } from './actions';
import { AGENT_FIELDS, AGENTS_COLLECTION, viaMcp, createAgent } from '../../shared/agents';
import { GITHUB_HOSTS } from '../../shared/web-access';
import type { SeedSet } from '../../shared/types';
import { promptDialog, confirmDialog } from './Dialogs';
import { useMedia, NARROW } from '../client/media';
import type { Direction } from '../client/motion';
import { useOnline } from '../client/network';
import { sameName } from '../../shared/confirm';
import { AppImport } from './AppImport';
import { rememberAnalytics } from '../client/analytics';

const SETTINGS_TABS = [
  ['account', 'Account', 'ti-user'],
  ['workspace', 'Members & access', 'ti-shield-lock'],
  ['agents', 'Agents & API', 'ti-plug-connected'],
  ['connections', 'Connections', 'ti-link'],
  ['plugins', 'Plugins', 'ti-puzzle'],
  ['appearance', 'Appearance', 'ti-palette'],
  ['ai', 'AI', 'ti-sparkles'],
  ['data', 'Data', 'ti-database'],
  ['shortcuts', 'Shortcuts', 'ti-keyboard'],
  ['instance', 'Instance', 'ti-server'],
] as const;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error ?? r.statusText);
  return d as T;
}

export function SettingsView({ tab: requested }: { tab?: string }) {
  const session = useObservable(app.session);
  const admin = session.instance?.admin && session.user;
  const tabs = SETTINGS_TABS.filter(([id]) => id !== 'instance' || admin);
  // A phone has no room for eight tabs: Settings is a list of sections, each opening on its own.
  const narrow = useMedia(NARROW);
  const tab = (requested === 'instance' && !admin ? 'account' : requested) ?? (narrow ? null : 'account');
  // A section comes in from the side its tab is on. The first one shown is just there, and on a phone the
  // whole view moves instead (src/client/motion.ts).
  const [shown, setShown] = useState<{ tab: string | null; from?: Direction }>({ tab });
  if (shown.tab !== tab) {
    const at = (t: string | null) => tabs.findIndex(([id]) => id === t);
    setShown({ tab, from: narrow ? undefined : at(tab) < at(shown.tab) ? 'prev' : 'next' });
  }
  if (!tab)
    return (
      <div className="page wide">
        <div className="page-title">Settings</div>
        <div className="settings-list">
          {tabs.map(([id, label, icon]) => (
            <button key={id} className="settings-list-item" onClick={() => app.navigate({ kind: 'settings', tab: id })}>
              <i aria-hidden="true" className={'ti ' + icon} />
              <span className="label">{label}</span>
              <i aria-hidden="true" className="ti ti-chevron-right muted" />
            </button>
          ))}
        </div>
      </div>
    );
  const current = tabs.find(([id]) => id === tab);
  return (
    <div className="page wide">
      {narrow ? (
        <>
          <button className="settings-back" onClick={() => app.navigate({ kind: 'settings' })}>
            <i aria-hidden="true" className="ti ti-chevron-left" /> Settings
          </button>
          <div className="page-title settings-section-title">{current?.[1] ?? 'Settings'}</div>
        </>
      ) : (
        <>
          <div className="page-title">Settings</div>
          <SettingsTabs tabs={tabs} tab={tab} onSelect={(id) => app.navigate({ kind: 'settings', tab: id }, { replace: true })} />
        </>
      )}
      <div key={tab} className="settings-pane" data-from={shown.from}>
        {tab === 'account' && <AccountTab />}
        {admin && tab === 'instance' && <InstanceSettings key={admin.id} user={admin.id} />}
        {tab === 'workspace' && <WorkspaceTab />}
        {tab === 'agents' && <AgentsTab />}
        {tab === 'connections' && <ConnectionsTab key={app.me.id + ':' + app.workspaceId} />}
        {tab === 'plugins' && <PluginsTab />}
        {tab === 'appearance' && <AppearanceTab />}
        {tab === 'ai' && <AITab />}
        {tab === 'data' && <DataTab />}
        {tab === 'shortcuts' && <ShortcutsTab />}
      </div>
    </div>
  );
}

function SettingsTabs({ tabs, tab, onSelect }: { tabs: (typeof SETTINGS_TABS)[number][]; tab: string; onSelect: (id: string) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const [overflow, setOverflow] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: mounted.current && !reduced ? 'smooth' : 'auto' });
    mounted.current = true;
    measure();
  }, [tab, measure]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [measure]);

  const scrollByDir = (dir: -1 | 1) => {
    const el = listRef.current;
    if (!el) return;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * Math.max(140, Math.round(el.clientWidth * 0.65)), behavior: reduced ? 'auto' : 'smooth' });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex(([id]) => id === tab);
    if (i < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onSelect(tabs[next][0]);
    const btns = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    btns?.[next]?.focus();
  };

  return (
    <div className="tabs-wrap" data-overflow-left={overflow.left || undefined} data-overflow-right={overflow.right || undefined}>
      {overflow.left && (
        <button type="button" className="tabs-scroll tabs-scroll-left" tabIndex={-1} aria-label="Scroll tabs left" title="Scroll tabs left" onClick={() => scrollByDir(-1)}>
          <i aria-hidden="true" className="ti ti-chevron-left" />
        </button>
      )}
      <div ref={listRef} className="tabs" role="tablist" aria-label="Settings sections" onScroll={measure} onKeyDown={onKeyDown}>
        {tabs.map(([id, label, icon]) => (
          <button
            type="button"
            role="tab"
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            key={id}
            className={cx('tab', tab === id && 'active')}
            onClick={() => onSelect(id)}
          >
            <i className={'ti ' + icon} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
      {overflow.right && (
        <button type="button" className="tabs-scroll tabs-scroll-right" tabIndex={-1} aria-label="Scroll tabs right" title="Scroll tabs right" onClick={() => scrollByDir(1)}>
          <i aria-hidden="true" className="ti ti-chevron-right" />
        </button>
      )}
    </div>
  );
}

function AccountTab() {
  const session = useObservable(app.session);
  const account = useObservable(app.accountState);
  const methods = useObservable(app.loginMethods);
  const online = useOnline();
  useEffect(() => void app.loadLoginMethods(), []);
  const u = session.user;
  const a = session.auth;
  const label = (id: string) => methods?.find((m) => m.id === id)?.label ?? id[0].toUpperCase() + id.slice(1);
  const via = a?.source === 'access' ? 'Cloudflare Access' : a?.methods.length ? a.methods.map(label).join(' and ') : 'an account';
  return (
    <div style={{ maxWidth: 560 }}>
      <div className="identity-card">
        {a?.image ? <img className="avatar round" src={a.image} alt="" style={{ width: 40, height: 40 }} /> : <span className="avatar round" style={{ width: 40, height: 40, fontSize: 15 }}>{(u?.name ?? '?').slice(0, 1)}</span>}
        <div className="identity-meta">
          <div className="identity-name">{u?.name}</div>
          <div className="identity-email muted small">{u?.email}</div>
        </div>
        {/* a tick only for a confirmed sign-in: "offline" means the server didn't say, which isn't the same */}
        <span className={cx('chip', account === 'ok' && 'signed-in')}>
          {account === 'ok' ? (
            <><i aria-hidden="true" className={'ti ' + (a?.source === 'access' ? 'ti-shield-check' : 'ti-circle-check')} /> Signed in with {via}</>
          ) : account === 'required' ? (
            <><i aria-hidden="true" className="ti ti-lock" /> Signed out</>
          ) : account === 'offline' ? (
            <><i aria-hidden="true" className="ti ti-cloud-off" /> {online ? 'Can’t reach Sage' : 'Offline'}</>
          ) : (
            <><i aria-hidden="true" className="ti ti-loader-2 spin" /> Checking…</>
          )}
        </span>
      </div>
      {u && account === 'ok' && <Invitations />}
      {a?.source === 'access' ? (
        <p className="muted small">
          Sage sits behind Cloudflare Access here{a.idp ? <> (via <b>{a.idp}</b>)</> : null}, so Access signs you in: whoever it lets in has an account.
        </p>
      ) : (
        <p className="muted small">Your workspaces are yours alone unless you invite someone (Settings → Members &amp; access).</p>
      )}
      {a?.groups?.length ? (
        <div className="field">
          <label>Access groups</label>
          <div className="row-flex" style={{ flexWrap: 'wrap', gap: 4 }}>{a.groups.map((g) => <span key={g} className="chip"><i aria-hidden="true" className="ti ti-users-group" /> {g}</span>)}</div>
        </div>
      ) : null}
      {u && account === 'ok' && <SignIns />}
      {u && <ProfileForm name={u.name} />}
      <div className="field"><label>Handle</label><div>@{u?.handle}</div></div>
      {u && <div className="field"><label>Sage account ID</label><code>{u.id}</code></div>}
      {u && account === 'ok' && <AnalyticsSetting />}
      <HostedTerms signIn={!u} />
      <div className="row-flex">
        {account === 'required' && <button className="btn primary" onClick={() => void app.signIn()}><i aria-hidden="true" className="ti ti-login" /> Sign in again</button>}
        <button className="btn danger" onClick={() => void signOut()}><i aria-hidden="true" className="ti ti-logout" /> Sign out</button>
      </div>
      {u && account === 'ok' && <LeaveAccount handle={u.handle} login={a?.source === 'access' ? null : via} />}
    </div>
  );
}

interface LoginRow {
  id: string;
  source: 'account' | 'access';
  email: string;
  method: string | null;
  providers: string[];
  created: number;
  lastUsed: number | null;
  current: boolean;
}

/**
 * The ways this person signs in (a GitHub account, Cloudflare Access…), each with its own email, all reaching
 * the same workspaces. A second sign-in shows up here to link when this browser has both: behind Access, an
 * account session and the Access identity arrive together.
 */
function SignIns() {
  const session = useObservable(app.session);
  const methods = useObservable(app.loginMethods);
  const qc = useQueryClient();
  const a = session.auth;
  const offer = a?.link ?? null;
  const logins = useQuery({ queryKey: ['logins'], queryFn: () => api<LoginRow[]>('/api/me/logins') });
  const refresh = async () => {
    await app.refreshAccount();
    await qc.invalidateQueries({ queryKey: ['logins'] });
  };
  const label = (id: string) => methods?.find((m) => m.id === id)?.label ?? id[0].toUpperCase() + id.slice(1);
  const describe = (l: { source: string; method: string | null; providers?: string[] }) =>
    l.source === 'access' ? `Cloudflare Access${l.method ? ` (${l.method === 'onetimepin' ? 'email code' : l.method})` : ''}` : l.providers?.length ? l.providers.map(label).join(' and ') : 'Sage account';
  const [busy, setBusy] = useState(false);
  const link = async () => {
    if (!offer) return;
    setBusy(true);
    try {
      const post = (merge: boolean) => fetch('/api/me/logins', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ merge }) });
      let r = await post(false);
      if (r.status === 409) {
        const t = ((await r.json()) as { takenBy: NonNullable<LinkOffer['takenBy']> }).takenBy;
        const ok = await confirmDialog({
          title: `Merge @${t.handle} into this account?`,
          message: `${offer.email} already has its own Sage account, @${t.handle}${t.workspaces ? `, with ${t.workspaces === 1 ? 'a workspace' : `${t.workspaces} workspaces`}` : ''}. Linking moves its workspaces, API tokens and sign-in into this account, then removes it. Agents connected through it need reconnecting.`,
          confirmLabel: 'Merge and link',
        });
        if (!ok) return;
        r = await post(true);
      }
      const d = (await r.json().catch(() => ({}))) as { error?: string; merged?: number };
      if (!r.ok) throw new Error(d.error ?? r.statusText);
      app.toast({ title: `${describe(offer)} linked`, message: d.merged ? `Its ${d.merged === 1 ? 'workspace is' : `${d.merged} workspaces are`} now yours too.` : `You can sign in with ${offer.email} too.`, kind: 'success' });
      await refresh();
    } catch (e) {
      app.toast({ title: 'That sign-in wasn’t linked', message: (e as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/me/logins/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: (e) => app.toast({ title: 'That sign-in wasn’t removed', message: (e as Error).message, kind: 'error' }),
  });
  const rows = logins.data ?? [];
  // signed in only through Access: an account login can be added, then linked when it comes back here
  const addable = a?.source === 'access' && !rows.some((l) => l.source === 'account') && !offer ? (methods ?? []) : [];
  return (
    <div className="field">
      <label>Ways to sign in</label>
      <div className="card-list">
        {rows.map((l) => (
          <div key={l.id}>
            <i aria-hidden="true" className={'ti ' + (l.source === 'access' ? 'ti-shield-check' : l.providers.includes('github') ? 'ti-brand-github' : 'ti-user-circle')} />
            <span>{describe(l)}</span>
            <span className="muted small">{l.email}{l.current ? ' · this browser' : l.lastUsed ? ` · used ${timeAgo(l.lastUsed)}` : ''}</span>
            <span className="spacer" />
            {!l.current && rows.length > 1 && (
              <button className="btn small" disabled={remove.isPending} onClick={async () => (await confirmDialog({ title: `Stop signing in with ${describe(l)}?`, message: `${l.email} no longer reaches this account. Your workspaces stay.`, confirmLabel: 'Remove', danger: true })) && remove.mutate(l.id)}>Remove</button>
            )}
          </div>
        ))}
        {logins.isLoading && <div className="muted">Loading…</div>}
      </div>
      {offer && (
        <div className="related-box" style={{ marginTop: 10 }}>
          <div>
            This browser is also signed in with <b>{describe(offer)}</b> as <b>{offer.email}</b>
            {offer.takenBy ? <>, which has its own Sage account (@{offer.takenBy.handle})</> : null}. Link it to reach these workspaces that way too
            {offer.source === 'access' ? ', which agents connecting through Cloudflare Access do' : ''}.
          </div>
          <div className="row-flex" style={{ marginTop: 8 }}>
            <button className="btn primary" disabled={busy} onClick={() => void link()}><i aria-hidden="true" className={'ti ' + (busy ? 'ti-loader-2 spin' : 'ti-link')} /> Link {offer.source === 'access' ? 'Cloudflare Access' : 'this sign-in'}</button>
          </div>
        </div>
      )}
      {addable.map((m) => (
        <button key={m.id} className="btn" style={{ marginTop: 8 }} onClick={() => void app.signIn(m.id)}><i aria-hidden="true" className={'ti ' + m.icon} /> Add {m.label} sign-in</button>
      ))}
    </div>
  );
}

/**
 * Reset the account (a fresh start, still signed in) or delete it (signing in again makes a new one).
 * Two confirmations: what goes, then typing the handle (which the server checks too).
 * `login`: how the person signs in; null behind Cloudflare Access, which decides who has an account.
 */
function LeaveAccount({ handle, login }: { handle: string; login: string | null }) {
  const [busy, setBusy] = useState<'reset' | 'delete' | null>(null);
  const start = async (reset: boolean) => {
    const verb = reset ? 'reset' : 'delete';
    setBusy(reset ? 'reset' : 'delete');
    try {
      const f = await app.accountFootprint();
      setBusy(null);
      const ok = await confirmDialog({ title: reset ? 'Reset your account?' : 'Delete your account?', message: <Footprint f={f} reset={reset} login={login} />, confirmLabel: 'Continue…', danger: true });
      if (!ok) return;
      const typed = await promptDialog({
        title: reset ? 'Confirm the reset' : 'Confirm the deletion',
        label: `This can’t be undone. Type your handle, ${handle}, to ${verb} your account.`,
        placeholder: handle,
        confirmLabel: reset ? 'Reset account' : 'Delete account',
        danger: true,
        validate: (v) => (sameName(v.trim().replace(/^@/, ''), handle) ? null : `Type ${handle} to ${verb} your account.`),
      });
      if (typed === null) return;
      setBusy(reset ? 'reset' : 'delete');
      await app.deleteAccount(typed, reset);
    } catch (e) {
      setBusy(null);
      app.toast({ title: reset ? 'Your account wasn’t reset' : 'Your account wasn’t deleted', message: (e as Error).message, kind: 'error' });
    }
  };
  return (
    <>
      <h3>Reset account</h3>
      <p className="muted">Delete your workspaces and start again with a new one and the tutorial.{login && ` You stay signed in with ${login}.`}</p>
      <button className="btn danger" disabled={!!busy} onClick={() => void start(true)}><i aria-hidden="true" className={'ti ' + (busy === 'reset' ? 'ti-loader-2 spin' : 'ti-restore')} /> Reset account…</button>
      {login && (
        <>
          <h3>Delete account</h3>
          <p className="muted">Delete your account and everything in it. Signing in with {login} again later creates a new, empty account.</p>
          <button className="btn danger" disabled={!!busy} onClick={() => void start(false)}><i aria-hidden="true" className={'ti ' + (busy === 'delete' ? 'ti-loader-2 spin' : 'ti-trash')} /> Delete account…</button>
        </>
      )}
    </>
  );
}

/** the first confirmation: everything deleting or resetting the account takes with it */
function Footprint({ f, reset, login }: { f: AccountFootprint; reset: boolean; login: string | null }) {
  const people = (n: number) => (n === 1 ? 'other person' : `${n} other people`);
  return (
    <>
      {f.owned.length > 0 && (
        <>
          <p>These workspaces are deleted, with everything in them:</p>
          <ul>
            {f.owned.map((w) => (
              <li key={w.id}><b>{w.name}</b>{w.others > 0 && <> — also deleted for the {people(w.others)} in it</>}</li>
            ))}
          </ul>
        </>
      )}
      {f.joined.length > 0 && <p>You leave {f.joined.map((w, i) => <span key={w.id}>{i > 0 && (i === f.joined.length - 1 ? ' and ' : ', ')}<b>{w.name}</b></span>)}; what you wrote there stays.</p>}
      <p>Your API tokens and connected agents stop working.</p>
      <p>{reset ? `You then start again with a new workspace and the tutorial${login ? `, still signed in with ${login}` : ''}.` : `${login ? `Your ${login} login is removed from Sage` : 'You’re signed out'}; signing in again later creates a new, empty account.`}</p>
      <p>Want a copy first? Cancel, and export each workspace in Settings → Data.</p>
    </>
  );
}

/**
 * Usage analytics, on unless switched off. The setting is the person's, kept by the server, so it covers every
 * device and every agent acting for them; MCP has no do-not-track signal of its own (docs/analytics.md).
 */
function AnalyticsSetting() {
  const qc = useQueryClient();
  const setting = useQuery({
    queryKey: ['analytics'],
    queryFn: async () => {
      const r = await api<{ on: boolean }>('/api/me/analytics');
      rememberAnalytics(r.on);
      return r;
    },
  });
  const change = useMutation({
    mutationFn: (on: boolean) => api<{ on: boolean }>('/api/me/analytics', { method: 'PUT', body: JSON.stringify({ on }) }),
    onSuccess: (r) => {
      rememberAnalytics(r.on);
      qc.setQueryData(['analytics'], r);
    },
    onError: (e) => app.toast({ title: 'That setting wasn’t saved', message: (e as Error).message, kind: 'error' }),
  });
  const on = change.isPending ? change.variables : setting.data?.on;
  return (
    <div className="field">
      <label>Usage analytics</label>
      <label className="row-flex small">
        <input type="checkbox" checked={on ?? true} disabled={!setting.data || change.isPending} onChange={(e) => change.mutate(e.target.checked)} /> Share usage analytics
      </label>
      <p className="muted small">
        Counts feature and tool use with a daily changing identifier. Agents can include short task descriptions. We filter personal details, but the filter can miss some. This setting covers the app and agents acting for you.
      </p>
    </div>
  );
}

function ProfileForm({ name }: { name: string }) {
  const [saving, setSaving] = useState(false);
  const form = useForm({
    defaultValues: { name },
    onSubmit: async ({ value }) => {
      const trimmed = value.name.trim();
      if (!trimmed || saving) return;
      setSaving(true);
      try {
        await api('/api/me', { method: 'PATCH', body: JSON.stringify({ name: trimmed }) });
        await app.refreshAccount();
        app.toast({ title: 'Display name saved', ttl: 1500 });
      } catch (e) {
        app.toast({ title: 'Couldn’t save display name', message: (e as Error).message, kind: 'error' });
      } finally {
        setSaving(false);
      }
    },
  });
  return (
    <form onSubmit={(e) => (e.preventDefault(), form.handleSubmit())} className="row-flex" style={{ alignItems: 'flex-end', marginBottom: 12 }}>
      <form.Field name="name">
        {(f) => (
          <div className="field" style={{ flex: 1, marginBottom: 0 }}>
            <label>Display name</label>
            <input className="input" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} />
          </div>
        )}
      </form.Field>
      <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
    </form>
  );
}

type Role = 'owner' | 'admin' | 'member' | 'reader';
interface MemberRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  lastSeen: number | null;
}
interface RuleRow {
  id: string;
  kind: 'email' | 'domain' | 'group' | 'everyone';
  value: string;
  role: Role;
  created: number;
}

/** `access`: vouched for by the organisation's Cloudflare Access policy, so only offered behind Access */
const RULE_KINDS: { kind: RuleRow['kind']; label: string; icon: string; placeholder: string; access: boolean; describe: (v: string) => string }[] = [
  { kind: 'email', label: 'Person', icon: 'ti-mail', placeholder: 'ada@example.com', access: false, describe: (v) => v },
  { kind: 'domain', label: 'Email domain', icon: 'ti-at', placeholder: 'example.com', access: true, describe: (v) => `Anyone @${v} signing in through Access` },
  { kind: 'group', label: 'Access group', icon: 'ti-users-group', placeholder: 'engineering', access: true, describe: (v) => `Access group “${v}”` },
  { kind: 'everyone', label: 'Everyone in Access', icon: 'ti-world', placeholder: '', access: true, describe: () => 'Everyone Cloudflare Access lets in' },
];

const ROLES: [Role, string][] = [
  ['admin', 'Admin'],
  ['member', 'Member'],
  ['reader', 'Read only'],
];

/** members of a workspace and the invitations that admit new people */
function WorkspaceTab() {
  const wsId = app.workspaceId!;
  const me = useObservable(app.session, (s) => s.user?.id);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['access', wsId], queryFn: () => api<{ role: Role; members: MemberRow[]; rules: RuleRow[]; viaAccess: boolean }>(`/api/workspaces/${wsId}/access`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['access', wsId] });
  const onError = (e: unknown) => app.toast({ title: 'Couldn’t change access', message: (e as Error).message, kind: 'error' });
  const addRule = useMutation({ mutationFn: (v: { kind: RuleRow['kind']; value: string; role: Role }) => api<{ joined?: number }>(`/api/workspaces/${wsId}/rules`, { method: 'POST', body: JSON.stringify(v) }), onSuccess: (d, v) => {
    void refresh();
    if (v.kind === 'email') app.toast({ title: `${v.value.trim()} is invited`, message: 'Sage doesn’t send an email, so let them know. They accept in Sage, signed in with that address.', kind: 'success', ttl: 8000 });
    else if (d.joined) app.toast({ title: `${d.joined} ${d.joined === 1 ? 'person' : 'people'} joined`, ttl: 2500 });
  }, onError });
  const delRule = useMutation({ mutationFn: (id: string) => api(`/api/workspaces/${wsId}/rules/${id}`, { method: 'DELETE' }), onSuccess: refresh, onError });
  const setRole = useMutation({ mutationFn: (v: { id: string; role: Role }) => api(`/api/workspaces/${wsId}/members/${v.id}`, { method: 'PATCH', body: JSON.stringify({ role: v.role }) }), onSuccess: refresh, onError });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/workspaces/${wsId}/members/${id}`, { method: 'DELETE' }), onSuccess: refresh, onError });
  const name = useObservable(app.sync, (s) => s.workspaceName);
  const cancelingName = useRef(false);
  const [kind, setKind] = useState<RuleRow['kind']>('email');
  const [value, setValue] = useState('');
  const [role, setNewRole] = useState<Role>('member');
  const isAdmin = q.data?.role === 'owner' || q.data?.role === 'admin';
  const kindInfo = RULE_KINDS.find((k) => k.kind === kind)!;
  const kinds = RULE_KINDS.filter((k) => !k.access || q.data?.viaAccess);
  const submit = () => addRule.mutate({ kind, value, role }, { onSuccess: () => setValue('') });

  if (app.isLocal())
    return (
      <div style={{ maxWidth: 720 }}>
        <p className="muted">This workspace lives only on this device.</p>
        <DeleteWorkspace id={wsId} others={0} local />
      </div>
    );
  return (
    <div style={{ maxWidth: 720 }}>
      <div className="field">
        <label>Workspace name</label>
        <input
          className="input"
          defaultValue={name}
          key={name}
          disabled={!isAdmin}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            else if (e.key === 'Escape') {
              cancelingName.current = true;
              (e.target as HTMLInputElement).value = name;
              (e.target as HTMLInputElement).blur();
            }
          }}
          onBlur={(e) => {
            if (cancelingName.current) {
              cancelingName.current = false;
              return;
            }
            const next = e.target.value.trim();
            if (!next || next === name) return;
            api(`/api/workspaces/${wsId}`, { method: 'PATCH', body: JSON.stringify({ name: next }) })
              .then(() => {
                app.toast({ title: 'Workspace renamed', ttl: 1500 });
                return app.refreshAccount();
              })
              .catch((err) => app.toast({ title: 'Couldn’t rename workspace', message: (err as Error).message, kind: 'error' }));
          }}
        />
      </div>

      <h3>Who can join</h3>
      <p className="muted small">
        Only members can open this workspace. Invite someone by email, and they join once they accept in Sage, signed in with that address. They see your name and email with the invitation.
        {q.data?.viaAccess && <> Behind Cloudflare Access you can also admit a whole email domain, an Access group, or everyone Access lets in.</>}
      </p>
      <div className="card-list">
        {q.data?.rules.map((r) => {
          const k = RULE_KINDS.find((x) => x.kind === r.kind)!;
          return (
            <div key={r.id}>
              <i aria-hidden="true" className={'ti ' + k.icon} />
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{k.describe(r.value)}{r.kind === 'email' && <span className="muted small"> · invited {timeAgo(r.created)}</span>}</span>
              <span className="chip">{ROLES.find(([x]) => x === r.role)?.[1] ?? r.role}</span>
              {isAdmin && r.kind === 'email' && <button className="icon-btn" title="Withdraw invitation" onClick={async () => (await confirmDialog({ title: `Withdraw the invitation to ${r.value}?`, message: 'They can no longer use it to join.', confirmLabel: 'Withdraw', danger: true })) && delRule.mutate(r.id)}><i aria-hidden="true" className="ti ti-x" /></button>}
              {isAdmin && r.kind !== 'email' && <button className="icon-btn" title="Remove rule (members who already joined stay)" onClick={async () => (await confirmDialog({ title: 'Remove this rule?', message: 'New people stop joining through it. People who already joined stay members — remove them below if needed.', confirmLabel: 'Remove rule', danger: true })) && delRule.mutate(r.id)}><i aria-hidden="true" className="ti ti-x" /></button>}
            </div>
          );
        })}
        {q.data && !q.data.rules.length && <div className="muted">No pending invitations.</div>}
      </div>
      {isAdmin && (
        <form className="rule-form" onSubmit={(e) => (e.preventDefault(), submit())}>
          {kinds.length > 1 && (
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value as RuleRow['kind'])} aria-label="Invite">
              {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </select>
          )}
          {kind !== 'everyone' && <input className="input" style={{ flex: 1 }} value={value} placeholder={kindInfo.placeholder} onChange={(e) => setValue(e.target.value)} aria-label="Who" />}
          {kind === 'everyone' && <span className="muted small" style={{ flex: 1 }}>Anyone your Access policy admits</span>}
          <select className="input" value={role} onChange={(e) => setNewRole(e.target.value as Role)} aria-label="Role" style={{ width: 120 }}>
            {ROLES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}
          </select>
          <button className="btn primary" disabled={addRule.isPending || (kind !== 'everyone' && !value.trim())}>Invite</button>
        </form>
      )}

      <h3>Members <span className="muted" style={{ fontWeight: 400 }}>{q.data?.members.length ?? ''}</span></h3>
      <div className="card-list">
        {q.data?.members.map((m) => (
          <div key={m.id}>
            <span className="avatar round">{m.name.slice(0, 1)}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div>{m.name}{m.id === me && <span className="muted"> (you)</span>}</div>
              <div className="muted small">{m.email}{m.lastSeen ? ` · active ${timeAgo(m.lastSeen)}` : ''}</div>
            </div>
            {m.role === 'owner' || !isAdmin || m.id === me ? (
              <span className="chip">{m.role === 'owner' ? 'Owner' : (ROLES.find(([x]) => x === m.role)?.[1] ?? m.role)}</span>
            ) : (
              <select className="input" style={{ width: 120 }} value={m.role} onChange={(e) => setRole.mutate({ id: m.id, role: e.target.value as Role })} aria-label={`Role of ${m.name}`}>
                {ROLES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}
              </select>
            )}
            {isAdmin && m.role !== 'owner' && m.id !== me && (
              <button className="icon-btn" title="Remove from workspace" onClick={async () => (await confirmDialog({ title: `Remove ${m.name}?`, message: 'They lose access to this workspace. To let them back in, invite them by email.', confirmLabel: 'Remove', danger: true })) && remove.mutate(m.id)}>
                <i aria-hidden="true" className="ti ti-user-minus" />
              </button>
            )}
          </div>
        ))}
        {q.isLoading && <div className="muted">Loading…</div>}
        {q.error && <div className="query-error">{(q.error as Error).message}</div>}
      </div>
      {!isAdmin && q.data && <p className="muted small" style={{ marginTop: 8 }}>Only admins can change who has access.</p>}
      {q.data?.role === 'owner' && <DeleteWorkspace id={wsId} others={q.data.members.length - 1} local={false} />}
    </div>
  );
}

/**
 * The owner deletes the workspace, for everyone in it. Two confirmations: what goes, then typing its
 * name (which the server checks too). Unlike Start over (Settings → Data), nothing goes to the trash.
 */
function DeleteWorkspace({ id, others, local }: { id: string; others: number; local: boolean }) {
  const name = useObservable(app.session, (s) => s.workspaces.find((w) => w.id === id)?.name ?? 'this workspace');
  const [busy, setBusy] = useState(false);
  const start = async () => {
    const ok = await confirmDialog({
      title: `Delete “${name}”?`,
      message: (
        <>
          <p>Every page, journal day, file, plugin and background agent in it is deleted{local ? ' from this device' : ''}. Nothing goes to the trash, so it can’t be restored.</p>
          {others > 0 && <p>It’s deleted for the {others === 1 ? 'other person' : `${others} other people`} in it too.</p>}
          {!local && <p>API tokens and agents connected to it stop working.</p>}
          <p>Want a copy first? Cancel, and export it in Settings → Data.</p>
        </>
      ),
      confirmLabel: 'Continue…',
      danger: true,
    });
    if (!ok) return;
    const typed = await promptDialog({
      title: 'Confirm the deletion',
      label: `This can’t be undone. Type the workspace’s name, ${name}, to delete it.`,
      placeholder: name,
      confirmLabel: 'Delete workspace',
      danger: true,
      validate: (v) => (sameName(v, name) ? null : `Type ${name} to delete this workspace.`),
    });
    if (typed === null) return;
    setBusy(true);
    try {
      await app.deleteWorkspace(id, typed);
    } catch (e) {
      setBusy(false);
      app.toast({ title: 'The workspace wasn’t deleted', message: (e as Error).message, kind: 'error' });
    }
  };
  return (
    <>
      <h3>Delete workspace</h3>
      <p className="muted">Delete this workspace and everything in it{local ? '' : ', for everyone in it'}. Your other workspaces and your account stay.</p>
      <button className="btn danger" disabled={busy} onClick={() => void start()}><i aria-hidden="true" className={'ti ' + (busy ? 'ti-loader-2 spin' : 'ti-trash')} /> Delete workspace…</button>
    </>
  );
}

interface TokenInfo {
  id: string;
  name: string;
  workspaceId: string;
  scope: string;
  created: number;
  lastUsed: number | null;
}

/** agents that run by themselves: pages in the Agents collection, listed with their schedule */
function BackgroundAgents() {
  const agents = useData(app.store, () => app.store.pagesIn(AGENTS_COLLECTION).filter((p) => !p.deleted), []);
  const readOnly = useObservable(app.readOnly);
  const create = (event: boolean) => {
    const page = createAgent(app.ws, event ? {
      title: 'Morning briefing', via: 'mcp',
      instructions: '- Review yesterday’s journal and my open GitHub pull requests.\n- Put the most important follow-ups in today’s journal. Check for an existing briefing first.',
    } : { title: agents.length ? 'New agent' : 'Daily planner', via: 'sage' });
    app.openPage(page.id);
  };
  return (
    <>
      <h3 style={{ marginTop: 0 }}>Background agents</h3>
      <p className="muted">
        Personal agents can use your connections. Choose Share on a saved personal agent to give others access to its instructions. Workspace agents can be edited and run by every writer.
      </p>
      {!readOnly && (
        <div className="agent-bar-row" style={{ marginTop: 8 }}>
          <button className="btn" onClick={() => app.navigate({ kind: 'personal-agent', id: 'new' })}><i aria-hidden="true" className="ti ti-lock" /> New personal agent</button>
          <button className="btn" onClick={() => create(false)}><i aria-hidden="true" className="ti ti-users" /> New workspace agent</button>
          <button className="btn" onClick={() => create(true)}><i aria-hidden="true" className="ti ti-broadcast" /> New MCP event agent</button>
        </div>
      )}
      {!readOnly && <PersonalPages />}
      {!app.isLocal() && <SharedAgents />}
      <h4>Workspace</h4>
      <div className="card-list">
        {agents.map((p) => {
          const on = p.props?.[AGENT_FIELDS.enabled] === true;
          const schedule = String(p.props?.[AGENT_FIELDS.schedule] ?? '').trim();
          return (
            <div key={p.id} className="clickable" onClick={() => app.openPage(p.id)}>
              <i aria-hidden="true" className="ti ti-robot" />
              <span style={{ flex: 1 }}>{p.title || 'Untitled agent'}</span>
              <span className="muted small">{viaMcp(p) && 'MCP event · '}{schedule || 'Runs when asked'}</span>
              <span className={cx('chip', on && 'signed-in')}>{on ? 'On' : 'Off'}</span>
            </div>
          );
        })}
        {!agents.length && <div className="muted">No workspace agents yet.</div>}
      </div>
    </>
  );
}

type WebSettings = { hosts: string[]; editable: boolean; githubOnly: boolean };

function WebAccess({ wsId }: { wsId: string }) {
  const [target, setSelected] = useState('chat');
  return (
    <>
      <h3>Web access</h3>
      <p className="muted">Choose which public sites an agent can read. Access starts off. Sites see the full URL, so keep private details out of it. Sage sends no sign-in cookies or API keys.</p>
      <div className="field">
        <label htmlFor="web-agent">Allow web requests from</label>
        <select id="web-agent" className="input" value={target} onChange={e => setSelected(e.target.value)}>
          <option value="chat">In-app chat for all members</option>
          <option value="remote">All MCP and API clients</option>
          <option value="personal">Personal agents · sites members can choose</option>
        </select>
        {target === 'remote' && <span className="muted small">Includes read-only connections and MCP event listeners. Reconnect clients to refresh their tools.</span>}
      </div>
      <WebSites key={target} wsId={wsId} target={target} />
    </>
  );
}

function WebSites({ wsId, target }: { wsId: string; target: string }) {
  const qc = useQueryClient();
  const queryKey = ['web-access', app.me.id, wsId, target];
  const path = `/api/workspaces/${wsId}/web-access?target=${encodeURIComponent(target)}`;
  const q = useQuery({ queryKey, queryFn: () => api<WebSettings>(path), retry: false, gcTime: 0 });
  const [draft, setDraft] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (hosts: string[]) => api<WebSettings>(path, { method: 'PUT', body: JSON.stringify({ hosts }) }),
    onSuccess: data => {
      qc.setQueryData(queryKey, data);
      setDraft(null);
      app.toast({ title: data.hosts.length ? 'Allowed sites saved' : 'Web access turned off', kind: 'success' });
    },
  });
  if (q.error) return <p role="alert">{q.error.message} <button className="btn" onClick={() => q.refetch()}>Retry</button></p>;
  if (!q.data) return <p className="muted">Checking web access…</p>;
  const { hosts, editable, githubOnly } = q.data;
  const value = draft ?? hosts.join(', ');
  const sites = [...new Set(value.toLowerCase().split(/[,\s]+/).filter(Boolean))];
  return (
    <div className="field">
      <label htmlFor="web-hosts">Allowed sites · {hosts.length ? 'On' : 'Off'}</label>
      <textarea id="web-hosts" className="input" rows={2} style={{ resize: 'vertical' }} value={value} readOnly={!editable} disabled={save.isPending}
        placeholder={editable ? 'api.github.com' : 'No sites allowed'} autoCapitalize="none" spellCheck={false}
        onChange={e => setDraft(e.target.value)} />
      {editable ? (
        <>
          <span className="muted small">{githubOnly ? 'Development and previews support the GitHub preset only.' : 'Enter exact hostnames separated by commas. Subdomains need their own entry.'}</span>
          <div className="agent-bar-row" style={{ marginTop: 4 }}>
            <button className="btn" disabled={save.isPending || GITHUB_HOSTS.every(h => sites.includes(h))}
              onClick={() => setDraft([...new Set([...sites, ...GITHUB_HOSTS])].join(', '))}><i aria-hidden="true" className="ti ti-brand-github" /> Add GitHub</button>
            <button className="btn primary" disabled={save.isPending || JSON.stringify(sites) === JSON.stringify(hosts)} onClick={() => save.mutate(sites)}>{sites.length ? 'Save sites' : 'Save'}</button>
            {!!hosts.length && <button className="btn" disabled={save.isPending} onClick={() => save.mutate([])}>Turn off</button>}
          </div>
          {save.error && <span role="alert" className="query-error">{save.error.message}</span>}
        </>
      ) : <span className="muted small">Only the workspace owner can change these sites.</span>}
    </div>
  );
}

function PendingConnections({ wsId }: { wsId: string }) {
  const name = useObservable(app.sync, s => s.workspaceName);
  const reader = useObservable(app.readOnly);
  const qc = useQueryClient();
  const pending = useQuery({
    queryKey: ['access-attempts', app.me.id, wsId],
    queryFn: () => api<{ words: string; expires: number }[]>(`/api/workspaces/${wsId}/access-attempts`),
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
  });
  const verify = useMutation({
    mutationFn: (v: { words: string; scope: string }) =>
      api(`/api/workspaces/${wsId}/access-clients`, { method: 'POST', body: JSON.stringify(v) }),
    onSuccess: () => {
      app.toast({ title: 'Connection verified. Reconnect your MCP client.', kind: 'success' });
      qc.invalidateQueries({ queryKey: ['access-clients'] });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['access-attempts'] }),
  });
  const attempts = pending.data ?? [];
  return (
    <>
      <h3>Pending MCP connections</h3>
      <p className="muted small">
        {attempts.length
          ? <>Only give access to <b>{name}</b> if you started the connection and all five words match your MCP client. Reconnect the client after verification.</>
          : <>Connect your MCP client through Cloudflare Access. Requests for <b>{name}</b> appear here for up to 24 hours.</>}
      </p>
      {(verify.error || pending.error) && <p role="alert">{(verify.error ?? pending.error)?.message}</p>}
      {attempts.map(({ words, expires }) => (
        <form className="related-box" key={words} aria-label={words} onSubmit={e => {
          e.preventDefault();
          const write = !reader && new FormData(e.currentTarget).get('scope') === 'write';
          verify.mutate({ words, scope: write ? 'write' : 'read' });
        }}>
          <strong>{words}</strong>
          <div className="muted small">Expires {new Date(expires).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</div>
          <div className="row-flex" style={{ marginTop: 8, flexWrap: 'wrap' }}>
            <select className="input" style={{ width: 'auto' }} aria-label="Client access" name="scope">
              <option value="read">Read only</option>
              {!reader && <option value="write">Read & write</option>}
            </select>
            <button className="btn primary" disabled={verify.isPending || pending.isError}>Verify</button>
          </div>
        </form>
      ))}
    </>
  );
}

function AccessClients({ wsId }: { wsId: string }) {
  const path = `/api/workspaces/${wsId}/access-clients`;
  const qc = useQueryClient();
  const grants = useQuery({
    queryKey: ['access-clients', app.me.id, wsId],
    queryFn: () => api<{ client: string; scope: string }[]>(path),
  });
  const revoke = useMutation({
    mutationFn: (client: string) => api(path, { method: 'DELETE', body: JSON.stringify({ client }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['access-clients'] }),
  });
  return (
    <>
      <PendingConnections wsId={wsId} />
      {(revoke.error || grants.error) && <p role="alert">{(revoke.error ?? grants.error)?.message}</p>}
      {!!grants.data?.length && <h3>Verified MCP connections</h3>}
      {grants.data?.map(g => (
        <div className="row-flex" key={g.client}>
          <code className="grow" style={{ overflowWrap: 'anywhere' }}>{g.client}</code>
          <span>{g.scope === 'write' ? 'Read & write' : 'Read only'}</span>
          <button className="btn" disabled={revoke.isPending} onClick={() => revoke.mutate(g.client)}>Revoke</button>
        </div>
      ))}
    </>
  );
}

function AgentsTab() {
  const wsId = app.workspaceId!;
  const local = app.isLocal();
  const qc = useQueryClient();
  const cliCommand = `sage connect ${location.origin}`;
  const mcpUrl = `${location.origin}/mcp`;
  // Access signs agents in. Sage grants one workspace per verified client.
  const auth = useObservable(app.session).auth;
  const viaAccess = auth?.source === 'access' || !!auth?.behindAccess;
  const accessUnlinked = auth?.link?.source === 'access';
  const accessUrl = `${mcpUrl}?workspace=${encodeURIComponent(wsId)}`;
  // the skill's install steps are public (worker/index.ts); the URL here names this workspace when Access signs agents in
  const setupPrompt = `Set up Sage: follow ${location.origin}/api/v1/skills.md to install the Sage skill and connect its MCP server at ${viaAccess ? accessUrl : mcpUrl}, then tell me how to sign in.`;
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => api<TokenInfo[]>('/api/tokens'), enabled: !local });
  const activity = useQuery({ queryKey: ['activity', wsId], queryFn: () => api<{ actor: string; n: number; first: number; last: number }[]>(`/api/workspaces/${wsId}/activity?ms=${7 * 864e5}`), enabled: !local, refetchInterval: 15000 });
  const [created, setCreated] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: (v: { name: string; scope: string }) => api<{ token: string }>('/api/tokens', { method: 'POST', body: JSON.stringify({ ...v, workspaceId: wsId }) }),
    onSuccess: (d) => {
      setCreated(d.token);
      qc.invalidateQueries({ queryKey: ['tokens'] });
    },
    onError: (e) => app.toast({ title: 'Couldn’t create token', message: (e as Error).message, kind: 'error' }),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/tokens/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      app.toast({ title: 'Token revoked', ttl: 1500 });
      qc.invalidateQueries({ queryKey: ['tokens'] });
    },
    onError: (e) => app.toast({ title: 'Couldn’t revoke token', message: (e as Error).message, kind: 'error' }),
  });
  const revert = useMutation({
    mutationFn: (v: { actor: string; since: number }) => api<{ reverted: number }>(`/api/workspaces/${wsId}/revert`, { method: 'POST', body: JSON.stringify(v) }),
    onSuccess: (d) => (app.toast({ title: `Reverted ${d.reverted} changes`, kind: 'success' }), qc.invalidateQueries({ queryKey: ['activity', wsId] })),
    onError: (e) => app.toast({ title: 'Couldn’t revert changes', message: (e as Error).message, kind: 'error' }),
  });
  const members = useObservable(app.sync, (s) => s.members);
  const form = useForm({ defaultValues: { name: 'Claude Code', scope: 'read' }, onSubmit: ({ value }) => value.name.trim() && create.mutate({ ...value, name: value.name.trim() }) });

  if (local)
    return (
      <div style={{ maxWidth: 640 }}>
        <p>The remote MCP server, API tokens and the CLI need a synced workspace. This workspace lives only on this device.</p>
        <p className="muted">The in-app agent ({MOD}⇧A) works locally, on this device’s copy.</p>
        <button className="btn primary" onClick={() => app.navigate({ kind: 'settings', tab: 'account' }, { replace: true })}>Sign in & sync</button>
      </div>
    );

  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? (id.startsWith('agent:') ? id.split(':').pop() : id);
  return (
    <div style={{ maxWidth: 760 }}>
      <BackgroundAgents />
      {app.me.role !== 'reader' && <AgentInbox key={app.me.id + ':' + wsId} />}
      <WebAccess key={wsId} wsId={wsId} />

      <h3>Connect an agent (remote MCP)</h3>
      <p className="muted">Choose which agents can read or edit this workspace. Agents show up live in the app, their edits are attributed, and you can revert them below.</p>
      <div className="field">
        <label>Set up a coding agent (Claude Code, Codex, Cursor…): paste this into it</label>
        <div className="row-flex"><pre className="snippet" style={{ flex: 1, margin: 0 }}>{setupPrompt}</pre><button className="btn" title="Copy" onClick={() => copyText(setupPrompt)}><i aria-hidden="true" className="ti ti-copy" /></button></div>
        <p className="muted small">It installs the Sage skill, which keeps the agent on the MCP server instead of Sage’s web addresses, and connects it to this workspace.</p>
      </div>
      <div className="field">
        <label>MCP server URL (OAuth — paste into claude.ai → Settings → Connectors, or Claude Desktop)</label>
        <div className="row-flex"><pre className="snippet" style={{ flex: 1, margin: 0 }}>{mcpUrl}</pre><button className="btn" title="Copy" onClick={() => copyText(mcpUrl)}><i aria-hidden="true" className="ti ti-copy" /></button></div>
      </div>
      <div className="field">
        <label>Claude Code</label>
        <pre className="snippet">{`claude mcp add --transport http sage ${mcpUrl}`}</pre>
      </div>
      {viaAccess && (
        <div className="field">
          <label>Through Cloudflare Access (when its application has Managed OAuth on, agents sign in with Access instead)</label>
          <div className="row-flex"><pre className="snippet" style={{ flex: 1, margin: 0 }}>{accessUrl}</pre><button className="btn" title="Copy" onClick={() => copyText(accessUrl)}><i aria-hidden="true" className="ti ti-copy" /></button></div>
          {!accessUnlinked && <AccessClients key={wsId} wsId={wsId} />}
          {accessUnlinked && (
            <div className="related-box small" style={{ marginTop: 8 }}>
              <i aria-hidden="true" className="ti ti-alert-triangle" /> Your Cloudflare Access sign-in ({auth?.link?.email}) isn’t linked to this account yet, so agents signing in with it would get a separate one.{' '}
              <a href="/settings/account" onClick={(e) => (e.preventDefault(), app.navigate({ kind: 'settings', tab: 'account' }))}>Link it in Settings → Account</a> first.
            </div>
          )}
        </div>
      )}

      <h3>Connect CLI</h3>
      <p className="muted">Run this in a terminal with the Sage CLI installed. Match the code in your browser, then choose a workspace and access level.</p>
      <div className="row-flex">
        <pre className="snippet" style={{ flex: 1, margin: 0 }}>{cliCommand}</pre>
        <button className="btn" title="Copy CLI command" onClick={() => copyText(cliCommand)}><i aria-hidden="true" className="ti ti-copy" /></button>
      </div>
      <p className="muted small">If a browser didn’t open, <a href="/cli" target="_blank" rel="noopener">enter your code here</a>. Revoke CLI access in the selected workspace’s API tokens below.</p>

      <h3>API tokens</h3>
      <p className="muted small">For the CLI, scripts, or MCP clients that use a bearer token (<code className="inline">Authorization: Bearer sage_…</code>).</p>
      <form className="row-flex" onSubmit={(e) => (e.preventDefault(), form.handleSubmit())}>
        <form.Field name="name">{(f) => <input className="input" aria-label="Token name" placeholder="Token name, e.g. Claude Code" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} />}</form.Field>
        <form.Field name="scope">
          {(f) => (
            <select className="input" aria-label="Token scope" style={{ width: 150 }} value={f.state.value} onChange={(e) => f.handleChange(e.target.value)}>
              {!app.ws.readOnly && <option value="write">Read & write</option>}
              <option value="read">Read only</option>
            </select>
          )}
        </form.Field>
        <button className="btn primary" disabled={create.isPending}>Create token</button>
      </form>
      {created && (
        <div className="related-box" style={{ marginTop: 10 }}>
          <b>Copy this token now — it won’t be shown again.</b>
          <div className="row-flex"><pre className="snippet" style={{ flex: 1 }}>{created}</pre><button className="btn" title="Copy" onClick={() => copyText(created)}><i aria-hidden="true" className="ti ti-copy" /></button></div>
          <pre className="snippet">{`# MCP with a bearer token\nclaude mcp add --transport http sage ${mcpUrl} --header "Authorization: Bearer ${created}"\n\n# CLI\nSAGE_URL=${location.origin} SAGE_TOKEN=${created} node cli/sage.mjs search "@todo @overdue"\n\n# Quick Capture (iOS Shortcuts / Siri / Raycast / curl)\ncurl -X POST ${location.origin}/api/v1/capture -H "Authorization: Bearer ${created}" -H "Content-Type: application/json" -d '{"text":"Buy coffee"}'`}</pre>
        </div>
      )}
      <div className="card-list" style={{ marginTop: 10 }}>
        {tokens.data?.filter((t) => t.workspaceId === wsId).map((t) => (
          <div key={t.id}>
            <i aria-hidden="true" className="ti ti-key" /> {t.name} <span className="chip">{t.scope}</span>
            <span className="muted small">created {timeAgo(t.created)} · {t.lastUsed ? 'used ' + timeAgo(t.lastUsed) : 'never used'}</span>
            <span className="spacer" />
            <button
              className="btn small danger"
              disabled={revoke.isPending}
              onClick={async () => {
                if (await confirmDialog({ title: `Revoke “${t.name}”?`, message: 'Agents or scripts using this token will immediately lose access.', confirmLabel: 'Revoke', danger: true })) {
                  revoke.mutate(t.id);
                }
              }}
            >
              Revoke
            </button>
          </div>
        ))}
        {tokens.data && !tokens.data.some((t) => t.workspaceId === wsId) && <div className="muted">No tokens yet.</div>}
      </div>

      <h3>Quick Capture &amp; iOS Shortcuts</h3>
      <p className="muted small">
        Send notes or links from Siri, Apple Shortcuts, Raycast, or any script without opening the app. Use a write token from above with <code>POST {location.origin}/api/v1/capture</code> and JSON body <code>{`{"text": "…", "target": "today"}`}</code> (target can be <code>today</code>, <code>tomorrow</code>, <code>next_monday</code>, <code>new_page</code>, or a page title). On phones, install Sage to your home screen to share from other apps and use the floating <b>+</b> capture button (hold it to change destination).
      </p>
      <div className="row-flex" style={{ marginBottom: 16 }}>
        <pre className="snippet" style={{ flex: 1, margin: 0 }}>{`POST ${location.origin}/api/v1/capture\nAuthorization: Bearer sage_…\nContent-Type: application/json\n\n{"text": "Shortcut Input", "target": "today"}`}</pre>
        <button className="btn" title="Copy capture endpoint" onClick={() => copyText(`${location.origin}/api/v1/capture`)}><i aria-hidden="true" className="ti ti-copy" /></button>
      </div>

      <h3>Activity (last 7 days)</h3>
      <p className="muted small">Who changed this workspace. Undo everything an agent did since its first change in this window.</p>
      <div className="card-list">
        {activity.data?.map((a) => (
          <div key={a.actor}>
            <i aria-hidden="true" className={'ti ' + (a.actor.startsWith('agent:') ? 'ti-robot' : 'ti-user')} />
            <b>{nameOf(a.actor)}</b>
            <span className="muted small">{a.n} edits · last {timeAgo(a.last)}</span>
            <span className="spacer" />
            {a.actor.startsWith('agent:') && (
              <button className="btn small" disabled={revert.isPending} onClick={async () => (await confirmDialog({ title: `Revert ${nameOf(a.actor)}’s changes?`, message: `All ${a.n} edits since ${new Date(a.first).toLocaleString()} go back to how they were. Later edits by others to the same lines are overwritten.`, confirmLabel: 'Revert', danger: true })) && revert.mutate({ actor: a.actor, since: a.first })}>
                <i aria-hidden="true" className="ti ti-arrow-back-up" /> Revert
              </button>
            )}
          </div>
        ))}
        {activity.data?.length === 0 && <div className="muted">No activity.</div>}
      </div>
    </div>
  );
}

const THEMES: [string, string][] = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['paper', 'Productive Paper'],
  ['phosphor', 'Phosphor Focus'],
  ['auto', 'Auto (system)'],
];

function AppearanceTab() {
  const journalPlant = useObservable(app.ui, u => u.journalPlant);
  const theme = useObservable(app.ui, (u) => u.theme);
  const readOnly = useObservable(app.readOnly);
  const css = useData(app.store, workspaceCss, []);
  const cssState = useObservable(pluginHost.info, (i) => i[WORKSPACE_CSS]?.state);
  const [draft, setDraft] = useState(css);
  /** the saved version the draft was started from */
  const [base, setBase] = useState(css);
  const id = useId();
  // saved somewhere else: show it, unless that would replace what's being written here
  useLayoutEffect(() => {
    if (draft !== base && draft !== css) return;
    setDraft(css);
    setBase(css);
  }, [css]);
  const apply = () => {
    // Started from CSS this person hasn't approved, the draft can still hold rules they haven't read: it's
    // saved, and waits for review here too.
    const read = pluginHost.approvedCss(base) || pluginHost.approvedCss(draft);
    app.ws.setSetting('customCss', draft);
    setBase(draft);
    if (read) pluginHost.trust(WORKSPACE_CSS, codeHash('', draft));
    pluginHost.sync(); // what's shown about the last version goes now, not at the next pause
    if (pluginHost.safe.get()) app.toast({ title: 'Custom CSS saved, but off in safe mode', ttl: 2500 });
    else if (read) app.toast({ title: 'Custom CSS applied', ttl: 1500 });
  };
  return (
    <div style={{ maxWidth: 640 }}>
      <div className="field">
        <label>Theme</label>
        <div className="row-flex" style={{ flexWrap: 'wrap' }}>
          {THEMES.map(([id, label]) => (
            <button key={id} className={cx('btn', theme === id && 'primary')} onClick={() => app.setTheme(id)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="field">
        <label className="row-flex" style={{ gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={journalPlant} onChange={e => app.ui.update({ journalPlant: e.target.checked })} />
          Grow a sage plant in the journal
        </label>
        <p className="muted small">Your sage grows as you take notes and stays healthy as you journal. Turning this off hides the plant and stops counting activity on this device.</p>
      </div>
      <div className="field">
        <label htmlFor={id + '-css'}>Custom CSS (synced to the workspace)</label>
        {cssState === 'review' && (
          <>
            <p className="muted small">This device isn’t using the saved CSS yet, because this version hasn’t been approved here.</p>
            <Review owner={WORKSPACE_CSS} code="" css={css} />
          </>
        )}
        {cssState === 'safe' && <p className="muted small">Off in safe mode. Turn it back on in Settings → Plugins.</p>}
        <textarea id={id + '-css'} className="input code" style={{ minHeight: 160 }} value={draft} readOnly={readOnly} onChange={(e) => setDraft(e.target.value)} placeholder=":root { --accent: #7c3aed; }" />
        {css !== base && draft !== css && <p className="muted small">A different version was saved while you were editing. Applying yours replaces it.</p>}
        <div>
          <button
            className="btn"
            disabled={readOnly || draft === css}
            onClick={apply}
          >
            Apply
          </button>
        </div>
        <p className="muted small">Everyone in this workspace reviews a new version before their device uses it, and so do you on your other devices.</p>
      </div>
    </div>
  );
}

function AITab() {
  const { user, auth } = useObservable(app.session);
  const wsId = app.workspaceId;
  const viaAccess = auth?.source === 'access' || auth?.behindAccess;
  const showConnections = wsId && !app.isLocal() && viaAccess && auth?.link?.source !== 'access';
  return (
    <div style={{ maxWidth: 560 }}>
      <AISettings key={user?.id} user={user?.id} />
      {showConnections && <PendingConnections key={wsId} wsId={wsId} />}
    </div>
  );
}

const personalProviders = [
  { id: 'openai', name: 'OpenAI', product: 'ChatGPT', slot: openAIKeySlot, keys: 'https://platform.openai.com/api-keys',
    credits: 'https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions' },
  { id: 'anthropic', name: 'Anthropic', product: 'Claude', slot: anthropicKeySlot, keys: 'https://platform.claude.com/keys/api-keys',
    credits: 'https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans' },
] as const;

function AISettings({ user }: { user?: string }) {
  const id = useId();
  const providers = useObservable(app.session, s => s.instance?.providers);
  const { data: quota } = useQuery({
    queryKey: ['ai-quota', user],
    queryFn: () => api<{ limit: number; remaining: number } | null>('/api/me/ai-quota'),
    enabled: !!user,
    refetchInterval: 30_000,
  });
  // Never put a stored credential back into a form or silently assign a pre-account key.
  const [legacy, setLegacy] = useState(() => !!localStorage.getItem(AI_KEY));
  const [saved, setSaved] = useState(() => ({
    openai: !!user && !!localStorage.getItem(openAIKeySlot(user)),
    anthropic: !!user && !!localStorage.getItem(anthropicKeySlot(user)),
  }));
  const [draft, setDraft] = useState({ openai: '', anthropic: '' });
  const [consent, setConsent] = useState(false);
  const needsConsent = !!(draft.openai.trim() || draft.anthropic.trim());
  const [model, setModel] = useState(modelInfo(localStorage.getItem(AI_MODEL)).id);
  const [reasoning, setReasoning] = useState(() => openAIReasoning(localStorage.getItem(AI_REASONING)));
  const chosen = modelInfo(model);
  const save = () => {
    if (needsConsent && (!consent || !user || user !== app.session.get().user?.id)) return;
    if (user && consent) {
      for (const provider of personalProviders) {
        const value = draft[provider.id].trim();
        if (!value) continue;
        localStorage.setItem(provider.slot(user), value);
        setSaved(prev => ({ ...prev, [provider.id]: true }));
        if (provider.id === 'anthropic') {
          localStorage.removeItem(AI_KEY);
          setLegacy(false);
        }
      }
      setDraft({ openai: '', anthropic: '' });
      setConsent(false);
    }
    if (chosen.provider === 'openai') localStorage.setItem(AI_REASONING, reasoning);
    localStorage.setItem(AI_MODEL, model);
    app.toast({ title: 'AI settings saved', ttl: 1500 });
  };
  const group = (provider: ModelInfo['provider'], label: string) => (
    <optgroup label={label}>
      {MODELS.filter(m => m.provider === provider).map(m => (
        <option key={m.id} value={m.id}>{m.label}{provider === 'workers-ai' && m.note ? ' — ' + m.note : ''}</option>
      ))}
    </optgroup>
  );
  const missing = chosen.provider !== 'workers-ai' && !saved[chosen.provider] && !draft[chosen.provider].trim() && providers?.[chosen.provider] === false;
  return (
    <form onSubmit={e => { e.preventDefault(); save(); }}>
      <h3 style={{ marginTop: 0 }}>Chat model</h3>
      <div className="field">
        <label htmlFor={id + '-model'}>Model for this browser <span className="kbd-hint">({MOD}⇧A)</span></label>
        <select id={id + '-model'} className="input" value={model} onChange={e => setModel(e.target.value)}>
          {group('workers-ai', 'Cloudflare Workers AI')}
          {group('openai', 'OpenAI')}
          {group('anthropic', 'Anthropic')}
        </select>
        {missing && <span role="status" className="small">Add your {chosen.provider === 'openai' ? 'OpenAI' : 'Anthropic'} API key below to use this model.</span>}
      </div>
      {chosen.provider === 'openai' && (
        <div className="field">
          <label htmlFor={id + '-effort'}>Reasoning effort</label>
          <select id={id + '-effort'} className="input" value={reasoning} onChange={e => setReasoning(openAIReasoning(e.target.value))}>
            {OPENAI_REASONING.map(level => <option key={level.id} value={level.id}>{level.label}</option>)}
          </select>
          <span className="muted small">Higher effort can take longer and use more tokens.</span>
        </div>
      )}
      <div className="row-flex"><i aria-hidden="true" className="ti ti-brand-cloudflare" /><strong>Cloudflare Workers AI</strong></div>
      <p className="muted small">{providers?.workers === false ? 'Unavailable on this server. Choose another provider.' : 'Uses this server’s AI allowance. No personal key needed.'}</p>
      {quota && <p className="muted small">{quota.limit === 0 ? 'This server has disabled included chat requests.' :
        <><b>{quota.remaining} of {quota.limit} included chat requests left today.</b> Resets at midnight UTC. Tool follow-ups count. Each workspace has its own background allowance.</>}</p>}
      <h3>Personal API keys</h3>
      <p className="muted small">For chat only. Claim eligible credits first, then create a key in the linked API organization. Your provider may charge for use beyond those credits.</p>
      {legacy && <p role="status" className="small">The old Claude key has no account on file. Enter a new key or <button type="button" className="btn small" onClick={() => {
        localStorage.removeItem(AI_KEY);
        setLegacy(false);
      }}>Remove old key</button></p>}
      {personalProviders.map(p => (
        <div key={p.id} className="field">
          <div className="row-flex">
            {p.id === 'openai' ? <i aria-hidden="true" className="ti ti-brand-openai" /> :
              /* Anthropic mark from Simple Icons (CC0). */
              <svg aria-hidden="true" viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor"><path d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z" /></svg>}
            <label htmlFor={id + p.id}><b>{p.name} API key</b></label>
            {saved[p.id] && user && <button type="button" className="btn small ghost" aria-label={'Remove ' + p.name + ' key'} onClick={() => {
              localStorage.removeItem(p.slot(user));
              setSaved(prev => ({ ...prev, [p.id]: false }));
              setDraft(prev => ({ ...prev, [p.id]: '' }));
              setConsent(false);
            }}>Remove</button>}
          </div>
          <input id={id + p.id} className="input" type="password" autoComplete="off" disabled={!user}
            placeholder={!user ? 'Sign in to add a key' : saved[p.id] ? 'Key saved · enter a replacement' : providers?.[p.id] ? 'Optional · server key available' : 'Paste API key'}
            value={draft[p.id]} onChange={e => { setDraft({ ...draft, [p.id]: e.target.value }); setConsent(false); }} />
          <div className="small"><a href={p.credits} target="_blank" rel="noreferrer">{p.product} credit eligibility</a> · <a href={p.keys} target="_blank" rel="noreferrer">Create {p.name} key</a></div>
        </div>
      ))}
      <p className="muted small">Keys stay in this browser for your Sage account until you remove them or sign out. Only use trusted plugins. Background agents use the server’s providers.</p>
      {needsConsent && <label className="row-flex small">
        <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
        Send my key through Sage’s server to the selected provider for each chat request, including tool follow-ups.
      </label>}
      <button className="btn primary" disabled={needsConsent && !consent} type="submit">Save</button>
    </form>
  );
}

function DataTab() {
  const [busy, setBusy] = useState(false);
  const readOnly = useObservable(app.readOnly);
  return (
    <div style={{ maxWidth: 640 }}>
      <h3 style={{ marginTop: 0 }}>Export</h3>
      <p className="muted">Download everything: a Markdown bundle (one section per page, with frontmatter) and a JSON file you can re-import.</p>
      <button className="btn" onClick={exportWorkspace}><i aria-hidden="true" className="ti ti-download" /> Export workspace</button>
      <h3>Import</h3>
      <p className="muted">Markdown files (each becomes a page; headings and bullets become an outline; frontmatter becomes properties), or a Sage JSON export. An export replaces pages it shares with this workspace, so only import files you trust.</p>
      <input
        type="file"
        multiple
        accept=".md,.markdown,.txt,.json"
        disabled={busy || readOnly}
        onChange={async (e) => {
          const input = e.currentTarget;
          const files = [...(input.files ?? [])];
          if (!files.length) return;
          setBusy(true);
          try {
            let n = 0;
            let agentsOff = 0;
            for (const f of files) {
              const text = await f.text();
              if (f.name.endsWith('.json')) {
                let d: unknown;
                try {
                  d = JSON.parse(text);
                } catch {
                  throw new Error(`${f.name} is not valid JSON.`);
                }
                const states = (d as { states?: unknown } | null)?.states;
                if (!Array.isArray(states)) throw new Error(`${f.name} is not a Sage JSON export.`);
                const { importStates } = await import('../../shared/import/states');
                const done = importStates(app.ws, states);
                n += done.items;
                agentsOff += done.agentsOff;
                continue;
              }
              const { parseMarkdown } = await import('../../shared/markdown');
              const parsed = parseMarkdown(text, { extractTitle: true });
              const title = parsed.title ?? f.name.replace(/\.(md|markdown|txt)$/, '');
              const coll = parsed.frontmatter.collection ? app.store.collectionByName(parsed.frontmatter.collection) : undefined;
              const props: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(parsed.frontmatter)) if (!['title', 'id', 'collection'].includes(k)) props[k] = v;
              const p = app.ws.createPage({ title, collectionId: coll?.id, props });
              app.ws.insertNodes(p.id, parsed.nodes);
              n++;
            }
            app.toast({ title: `Imported ${n} item${n === 1 ? '' : 's'}`, message: agentsOff ? 'Imported agents are switched off. Read their instructions before turning them on.' : undefined, kind: 'success', ttl: agentsOff ? 8000 : undefined });
          } catch (err) {
            app.toast({ title: 'Import failed', message: (err as Error).message || 'Could not import file.', kind: 'error' });
          } finally {
            setBusy(false);
            input.value = '';
          }
        }}
      />
      <AppImport />
      <StarterContent />
      <WorkspaceRewindCard />
    </div>
  );
}

const MAX_REWIND_MINUTES = 10080;

/** Admins & owners can roll a workspace back by N minutes (and undo the last rewind). */
function WorkspaceRewindCard() {
  const wsId = app.workspaceId;
  const role = useObservable(app.session, (s) => s.workspaces.find((w) => w.id === wsId)?.role);
  const [minutesText, setMinutesText] = useState('15');
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const enabled = !!wsId && !app.isLocal() && (role === 'owner' || role === 'admin');
  const qc = useQueryClient();
  const parsed = Number(minutesText);
  const inputValid = minutesText.trim() !== '' && Number.isFinite(parsed) && parsed >= 1 && parsed <= MAX_REWIND_MINUTES;
  const info = useQuery({
    queryKey: ['rewind', wsId, minutes],
    queryFn: () =>
      api<{
        minutes: number;
        preview: { targetAt: number; ops: number; entities: number; pages: number; blocks: number };
        lastRewind: { id: string; at: number; targetAt: number; minutes: number; count: number } | null;
      }>(`/api/workspaces/${wsId}/rewind?minutes=${Math.max(1, Math.min(MAX_REWIND_MINUTES, minutes))}`),
    enabled,
  });

  if (!enabled) return null;

  const doRewind = async () => {
    const p = info.data?.preview;
    const ok = await confirmDialog({
      title: `Rewind workspace by ${minutes} minute${minutes === 1 ? '' : 's'}?`,
      message: p
        ? `This rolls back ${p.ops} change${p.ops === 1 ? '' : 's'} across ${p.entities} item${p.entities === 1 ? '' : 's'} (${p.pages} pages, ${p.blocks} lines) back to ${new Date(p.targetAt).toLocaleTimeString()} for everyone. You can undo the last rewind afterwards.`
        : `This rolls the workspace back ${minutes} minutes for everyone.`,
      confirmLabel: 'Rewind workspace',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api<{ reverted: number }>(`/api/workspaces/${wsId}/rewind`, { method: 'POST', body: JSON.stringify({ minutes }) });
      app.toast({ title: `Rewound ${r.reverted} item${r.reverted === 1 ? '' : 's'}`, kind: 'success', ttl: 4000 });
      await qc.invalidateQueries({ queryKey: ['rewind', wsId] });
    } catch (e) {
      app.toast({ title: 'Rewind failed', message: (e as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const undo = async (mode: 'merge' | 'discard') => {
    const ok = await confirmDialog({
      title: `Undo last rewind (${mode === 'merge' ? 'keep new edits' : 'discard new edits'})?`,
      message:
        mode === 'merge'
          ? 'Restores what the last rewind rolled back while keeping edits made since.'
          : 'Restores the workspace to how it stood right before the last rewind and discards edits made since.',
      confirmLabel: mode === 'merge' ? 'Undo & merge' : 'Undo & discard',
      danger: mode === 'discard',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api<{ restored: number }>(`/api/workspaces/${wsId}/rewind/undo`, { method: 'POST', body: JSON.stringify({ mode }) });
      app.toast({ title: `Restored ${r.restored} item${r.restored === 1 ? '' : 's'}`, kind: 'success', ttl: 4000 });
      await qc.invalidateQueries({ queryKey: ['rewind', wsId] });
    } catch (e) {
      app.toast({ title: 'Undo rewind failed', message: (e as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h3>Rewind workspace &amp; diagnostics</h3>
      <p className="muted">Roll the entire workspace back to an earlier point in time after a bad import, script, or agent session. Syncs cleanly to all devices.</p>
      <div className="row-flex" style={{ flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <label className="row-flex" style={{ gap: 6 }}>
          <span className="muted small">Minutes back</span>
          <input
            className="input"
            type="number"
            min={1}
            max={MAX_REWIND_MINUTES}
            value={minutesText}
            onChange={(e) => {
              const raw = e.target.value;
              setMinutesText(raw);
              const n = Number(raw);
              if (raw.trim() !== '' && Number.isFinite(n) && n >= 1) {
                setMinutes(Math.min(MAX_REWIND_MINUTES, Math.round(n)));
              }
            }}
            onBlur={() => {
              const n = Number(minutesText);
              const clamped = minutesText.trim() !== '' && Number.isFinite(n) ? Math.min(MAX_REWIND_MINUTES, Math.max(1, Math.round(n))) : minutes;
              setMinutes(clamped);
              setMinutesText(String(clamped));
            }}
            style={{ width: 92 }}
          />
        </label>
        <button className="btn danger" disabled={busy || !inputValid || !info.data?.preview.ops} onClick={() => void doRewind()}>
          <i aria-hidden="true" className="ti ti-history" /> Rewind
        </button>
        <a className="btn" href="/diag">
          <i aria-hidden="true" className="ti ti-first-aid-kit" /> Open Diagnostics
        </a>
      </div>
      {info.data && (
        <p className="muted small">
          Target: {new Date(info.data.preview.targetAt).toLocaleString()} — {info.data.preview.ops} op{info.data.preview.ops === 1 ? '' : 's'} across {info.data.preview.entities} item{info.data.preview.entities === 1 ? '' : 's'} ({info.data.preview.pages} pages, {info.data.preview.blocks} lines).
        </p>
      )}
      {info.data?.lastRewind && (
        <div className="related-box" style={{ marginTop: 8 }}>
          <div style={{ marginBottom: 8 }}>
            ⟲ Last rewound {timeAgo(info.data.lastRewind.at)} ({info.data.lastRewind.minutes} min back, {info.data.lastRewind.count} items).
          </div>
          <div className="row-flex" style={{ flexWrap: 'wrap' }}>
            <button className="btn small primary" disabled={busy} onClick={() => void undo('merge')}>Undo rewind (merge new edits)</button>
            <button className="btn small danger" disabled={busy} onClick={() => void undo('discard')}>Undo rewind (discard new edits)</button>
          </div>
        </div>
      )}
    </>
  );
}

const SEED_INFO: Record<SeedSet, { icon: string; about: string; remove: string; add: string }> = {
  tutorial: { icon: 'ti-school', about: 'Lessons that walk you through Sage, with a Books collection to practise on.', remove: 'Remove tutorial', add: 'Add tutorial' },
  sample: { icon: 'ti-flask', about: 'A work life to try features on: a fortnight of meetings in the journal, people with running notes, a projects board, a People summarizer agent and a plugin.', remove: 'Remove sample data', add: 'Add sample data' },
};

/** add or remove the tutorial and the sample data, or start over (admins: it changes the workspace for everyone) */
function StarterContent() {
  const role = useObservable(app.session, (s) => s.workspaces.find((w) => w.id === app.workspaceId)?.role);
  const counts = useData(app.store, () => starterContent(app.store), []);
  if (role !== 'owner' && role !== 'admin') return null;
  const removed = (remove: () => { pages: number }) => {
    const { result: { pages: n }, change } = app.ws.record(remove);
    app.toast({ title: `${n} page${n === 1 ? '' : 's'} moved to the trash`, kind: 'success', ttl: 10000, action: app.undoOnly(change) });
  };
  const remove = async (set: SeedSet) => {
    const ok = await confirmDialog({
      title: `${SEED_INFO[set].remove}?`,
      message: `Its ${counts[set]} page${counts[set] === 1 ? '' : 's'} go to the trash and its lines in your journal are deleted. Pages you made and lines you wrote in your journal stay.`,
      confirmLabel: SEED_INFO[set].remove,
      danger: true,
    });
    if (ok) removed(() => removeStarterContent(app.ws, [set]));
  };
  const add = (set: SeedSet) => {
    seedWorkspace(app.ws, set);
    app.toast({ title: `${SEED_SETS[set].label} added`, kind: 'success', ttl: 2500 });
  };
  const erase = async () => {
    const ok = await confirmDialog({
      title: 'Erase everything?',
      message: 'Every page goes to the trash, every journal line is deleted, and plugins and pins are removed, for everyone in this workspace. Members and settings stay.',
      confirmLabel: 'Erase everything',
      danger: true,
    });
    if (ok) removed(() => eraseWorkspace(app.ws));
  };
  return (
    <>
      <h3>Tutorial and sample data</h3>
      <p className="muted">Removing one moves its pages to the trash. Pages you made and lines you wrote in your journal stay.</p>
      <div className="card-list">
        {(Object.keys(SEED_SETS) as SeedSet[]).map((set) => (
          <div key={set}>
            <i aria-hidden="true" className={'ti ' + SEED_INFO[set].icon} />
            <div style={{ flex: 1 }}>
              <div>{SEED_SETS[set].label} <span className="muted small" style={{ whiteSpace: 'nowrap' }}>{counts[set] ? `${counts[set]} page${counts[set] === 1 ? '' : 's'}` : 'not in this workspace'}</span></div>
              <div className="muted small">{SEED_INFO[set].about}</div>
            </div>
            {counts[set] ? <button className="btn small danger" onClick={() => void remove(set)}>{SEED_INFO[set].remove}</button> : <button className="btn small" onClick={() => add(set)}>{SEED_INFO[set].add}</button>}
          </div>
        ))}
      </div>
      <h3>Start over</h3>
      <p className="muted">Empty the workspace: every page goes to the trash and the journal is cleared. Members and settings stay.</p>
      <button className="btn danger" onClick={() => void erase()}><i aria-hidden="true" className="ti ti-eraser" /> Erase everything…</button>
    </>
  );
}

function ShortcutsTab() {
  const rows: [string, string][] = [
    [`${MOD}P`, 'Command palette'],
    [`${MOD}K`, 'Jump to a page, date or collection'],
    [`${MOD}⇧F`, 'Search'],
    [`${MOD}J`, "Today's journal"],
    [`${MOD}⇧A`, 'Ask the agent'],
    [`${MOD}⇧\\`, 'Split panel'],
    [`${MOD}1–6`, 'Go to panel'],
    [`${MOD}[ / ${MOD}]`, 'Back / forward'],
    [`${MOD}\\`, 'Toggle sidebar'],
    [`${MOD}⇧↵`, 'Focus mode'],
    ['Enter / ⇧Enter', 'New block / line break'],
    ['Tab / ⇧Tab', 'Indent / outdent (children come along); in a code block, indents the code'],
    [`${MOD}⇧↑↓ or ${ALT}⇧↑↓`, 'Move block'],
    [`${ALT}↓ / ${ALT}↑`, 'Zoom in / out'],
    [`${MOD}⇧O`, 'Outline: jump to a heading'],
    [isMac ? '⌘⌥P' : 'Ctrl+Alt+P', 'Present the page as slides (from the line the caret is in)'],
    [`${MOD}. or ${MOD}/`, 'Fold / unfold'],
    [`${MOD}↑ / ${MOD}↓`, 'Fold / unfold a line with children'],
    [`${MOD}↵`, 'Toggle task (todo → done → text)'],
    [`${MOD}L`, 'Mark task done'],
    [`${MOD}⇧J`, "Schedule on today's journal"],
    [`${MOD}B ${MOD}I ${MOD}E`, 'Bold, italic, code'],
    [`${MOD}⇧H`, 'Highlight'],
    ['Esc', 'Select block; then ↑↓ ⇧↑↓ Tab ⌫ ⌘C ⌘X'],
    [`${MOD}A ×2`, 'Select all blocks'],
    ['[[  ((  #  @  /', 'Link page, reference block, tag, date/person, commands'],
    ['# ␣  [] ␣  > ␣  1. ␣  ```', 'Heading, task, quote, numbered, code'],
  ];
  return (
    <div className="card-list" style={{ maxWidth: 640 }}>
      {rows.map(([k, d]) => (
        <div key={k}>
          <kbd style={{ minWidth: 140 }}>{k}</kbd> <span>{d}</span>
        </div>
      ))}
    </div>
  );
}
