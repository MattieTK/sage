import { inApp, signInThroughApp } from '../app/bridge';
import { storageNamespace } from '../../shared/identity';
// The app controller: account session, the open workspace replica (store + IndexedDB + sync),
// and UI state (panels, palette, editing focus, selection, toasts). One instance per window.
import type { AgentDraft } from '../ai/draft';
import { forgetKeys } from '../ai/config';
import { ensureAgentsCollection } from '../../shared/agents';
import { isPrivateOutline } from './private-outline';
import { Store } from '../../shared/store';
import { coalesceOps } from '../../shared/ops';
import { HLC, uid } from '../../shared/hlc';
import { Workspace, type Change } from '../../shared/workspace';
import type { Member, Op, SeedSet } from '../../shared/types';
import type { Peer } from '../../shared/protocol';
import { seedWorkspace } from '../../shared/seed';
import { todayIso, journalTitle } from '../../shared/dates';
import { hasPendingWork, openLocalDB, upgradeReplicas, deleteLocalDB, type LocalDB } from './db';
import { isNarrow, NARROW } from './media';
import { move, paneMove, type Motion } from './motion';
import { SyncClient, type SyncDiag, type SyncStatus } from './sync';
import { Observable } from './observable';
import { api } from './network';
import { addPick, parsePicks, type Pick } from '../../shared/jump';
import { uploadRefusal } from '../../shared/files';

export interface User {
  id: string;
  email: string;
  name: string;
  handle: string;
}

export interface WorkspaceRef {
  id: string;
  name: string;
  role: string;
  local?: boolean;
}

/** how the signed-in person got here: an account (Better Auth) or Cloudflare Access in front of the app */
export interface AuthInfo {
  source: 'account' | 'access';
  /** login methods linked to the account, e.g. ['github'] */
  methods: string[];
  email?: string;
  image: string | null;
  /** Access only */
  groups: string[];
  idp: string | null;
  /** where signing out of Cloudflare Access goes, when the app sits behind it */
  logout: string | null;
  /** a Cloudflare Access identity came with the request: the app sits behind Access */
  behindAccess?: boolean;
  /** this browser is also signed in another way that isn't linked to this account yet (Settings → Account) */
  link?: LinkOffer | null;
}

/** a second sign-in on this browser that could be linked to the account (worker/directory.ts) */
export interface LinkOffer {
  source: 'account' | 'access';
  email: string;
  method: string | null;
  /** it already has its own Sage account, made when it was used alone */
  takenBy: { name: string; handle: string; workspaces: number } | null;
}

/** what deleting the account takes with it (worker/directory.ts) */
export interface AccountFootprint {
  /** deleted for everyone in them; `others`: how many other people are members */
  owned: { id: string; name: string; others: number }[];
  /** the account leaves these */
  joined: { id: string; name: string }[];
}

export interface LoginMethod {
  id: string;
  label: string;
  icon: string;
}

export interface Session {
  instance?: { admin: boolean; providers: import('../../shared/instance').Providers };
  user: User | null;
  workspaces: WorkspaceRef[];
  current: string | null;
  /** how the signed-in person signed in */
  auth?: AuthInfo;
}

export type Route =
  | { kind: 'pick-page' }
  | { kind: 'page'; pageId: string; focus?: string | null; highlight?: string | null }
  | { kind: 'collection'; collectionId: string; viewId?: string; /** the text in the view's search box */ q?: string }
  | { kind: 'journal'; date?: string }
  | { kind: 'search'; q?: string }
  | { kind: 'tasks' }
  | { kind: 'trash' }
  /** everything uploaded to the workspace; `file` (an upload's id) is the one to show */
  | { kind: 'files'; file?: string }
  | { kind: 'shared-agent'; workspace: string; id: string }
  | { kind: 'personal-agent'; id: string; initialTitle?: string }
  | { kind: 'settings'; tab?: string }
  | { kind: 'plugin'; type: string; state?: unknown }
  | { kind: 'graph' }
  | { kind: 'agent' };

export interface Panel {
  id: string;
  route: Route;
  back: Route[];
  fwd: Route[];
}

export interface Editing {
  /** outliner instance key (panel + root) */
  key: string;
  blockId: string;
  /** caret position to restore; -1 = end */
  caret?: number;
  /** with `caret`, the other end of a text selection to restore (text highlighted before editing began) */
  focus?: number;
  /** Undo and redo restore the selection even if the same editor still has focus. */
  restore?: boolean;
  /** moving up or down from another line: the x on screen the caret keeps, on this line's last visual line
      (`up`) or its first. Tokens, indents and checkboxes make character offsets a poor guide to that. */
  goal?: { x: number; up: boolean };
  /** in a table: the cell the caret is in, or that's selected */
  cell?: CellSpot;
  seq?: number;
}

/** A table's selected cell, or the one being edited (`typing`). Row 0 is the header. */
export interface CellSpot {
  row: number;
  col: number;
  /** the opposite corner, when several cells are selected */
  toRow?: number;
  toCol?: number;
  typing?: boolean;
  /** Typing on a selected cell replaces what's in it: the editor opens empty with this typed. '' for the start of a
      composed character (´, or a word in an IME), which the browser types itself. */
  fresh?: string;
}

export interface Toast {
  id: string;
  title: string;
  message?: string;
  kind?: 'info' | 'error' | 'success';
  action?: { label: string; run: () => void };
  /** a second button after `action` (Undo, then Open) */
  also?: { label: string; run: () => void };
  ttl?: number;
}

export interface UIState {
  panels: Panel[];
  active: number;
  sidebar: boolean;
  focusMode: boolean;
  palette: null | { mode: 'commands' | 'jump' | 'new' | 'move' | 'link'; q?: string; payload?: unknown };
  editing: Editing | null;
  selection: {
    key: string;
    ids: string[];
    anchor: string;
    /** what a select-all replaced, which Escape puts back: lines that were selected, or the line being edited
        with all its text selected (the first ⌘A selects the line's text, the second every line) */
    prior?: { ids: string[]; anchor: string } | { blockId: string; length: number };
  } | null;
  toasts: Toast[];
  aiOpen: boolean;
  modal: null | { kind: string; props?: Record<string, unknown> };
  /** a page whose history is open, and the panel it's open in */
  history: null | { panelId: string; pageId: string };
  theme: string;
  journalPlant: boolean;
  sidebarWidth: number;
}

export interface SyncState {
  status: SyncStatus;
  detail?: string;
  pending: number;
  peers: Peer[];
  members: Member[];
  you: Member | null;
  workspaceName: string;
  /** how the connection is going, for the sync details panel (null for a workspace only on this device) */
  diag: SyncDiag | null;
}

// sage.tk.gg briefly served the Access-protected installation. Never load that session
// here or let public sign-in's account-switch cleanup delete its offline replicas.
const LS_SESSION = typeof location !== 'undefined' && location.hostname === 'sage.tk.gg' ? 'sage.public.session' : `${storageNamespace}.session`;
const LS_CLIENT = `${storageNamespace}.client`;
/** copies of workspaces this person lost access to that are still to be deleted, in case a reload interrupts it */
const LS_REVOKED = `${storageNamespace}.revoked`;
const LS_UI = `${storageNamespace}.ui`;
/** Cloudflare Access's own address for signing out, on every hostname behind it */
const ACCESS_LOGOUT = '/cdn-cgi/access/logout';
/** how long signing out waits for each answer (ms) */
const SIGN_OUT_WAIT = 15_000;
/** this tab went away to sign in: coming back, it says it's opening rather than starting blank */
const SS_SIGNING_IN = 'sage.signing-in';

export const LOCAL_USER: Member = { id: 'local', name: 'Me', handle: 'me', role: 'owner', color: '#2f6f5e' };

function clientId() {
  let c = localStorage.getItem(LS_CLIENT);
  if (!c) localStorage.setItem(LS_CLIENT, (c = uid(6)));
  return c;
}

function loadSession(): Session {
  try {
    return JSON.parse(localStorage.getItem(LS_SESSION) ?? '') as Session;
  } catch {
    return { user: null, workspaces: [], current: null };
  }
}

function revoked(): WorkspaceRef[] {
  try {
    return JSON.parse(localStorage.getItem(LS_REVOKED) ?? '[]') as WorkspaceRef[];
  } catch {
    return [];
  }
}

function setRevoked(list: WorkspaceRef[]) {
  if (list.length) localStorage.setItem(LS_REVOKED, JSON.stringify(list));
  else localStorage.removeItem(LS_REVOKED);
}

export class App {
  session = new Observable<Session>(loadSession());
  ui: Observable<UIState>;
  // Memory only. Closing the panel keeps a draft, leaving the replica discards it.
  agentDraft = new Observable<AgentDraft>({ text: '' });
  sync = new Observable<SyncState>({ status: 'local', pending: 0, peers: [], members: [], you: null, workspaceName: '', diag: null });
  ready = new Observable<boolean>(false);
  /** the signed-in person may only read the open workspace */
  readOnly = new Observable<boolean>(false);

  store!: Store;
  ws!: Workspace;
  db!: LocalDB;
  syncClient: SyncClient | null = null;
  /** Only the isolated homepage frame enables the sample's interactive controls. */
  demo = false;
  workspaceId: string | null = null;
  private persistQueue = new Map<string, { k: Op['k']; id: string }>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private opQueue: Op[] = [];
  editSeq = 0;
  /** how the last navigation happened: panels restore scroll positions for history moves */
  lastNavKind: 'push' | 'history' = 'push';
  /** hooks other modules attach to (plugin host, agent) */
  hooks = new EventTarget();

  constructor() {
    this.ready.subscribe(() => {
      if (!this.ready.get()) this.agentDraft.set({ text: '' });
    });
    let saved: Partial<UIState> = {};
    try {
      saved = JSON.parse(localStorage.getItem(LS_UI) ?? '{}');
    } catch {
      /* ignore */
    }
    this.ui = new Observable<UIState>({
      panels: [{ id: uid(6), route: { kind: 'journal' }, back: [], fwd: [] }],
      active: 0,
      // on a phone the sidebar is an overlay: start on the page, not the menu
      sidebar: isNarrow() ? false : (saved.sidebar ?? true),
      focusMode: false,
      palette: null,
      editing: null,
      selection: null,
      toasts: [],
      aiOpen: false,
      modal: null,
      history: null,
      // on a phone, apps go dark with everything else
      theme: saved.theme ?? (inApp ? 'auto' : 'light'),
      journalPlant: saved.journalPlant ?? true,
      sidebarWidth: saved.sidebarWidth ?? 248,
    });
    // the sidebar preference is the desktop one: opening and closing the phone overlay doesn't change it
    let sidebarPref = saved.sidebar ?? true;
    this.ui.subscribe(() => {
      const u = this.ui.get();
      if (!isNarrow()) sidebarPref = u.sidebar;
      localStorage.setItem(LS_UI, JSON.stringify({ sidebar: sidebarPref, theme: u.theme, journalPlant: u.journalPlant, sidebarWidth: u.sidebarWidth }));
    });
    // crossing the phone breakpoint (rotation, window resize): overlay closed on a phone, preference on desktop
    if (typeof matchMedia !== 'undefined') matchMedia(NARROW).addEventListener('change', (e) => this.ui.update({ sidebar: e.matches ? false : sidebarPref }));
  }

  private saveSession(s: Session) {
    this.session.set(s);
    localStorage.setItem(LS_SESSION, JSON.stringify(s));
  }

  get me(): Member {
    const s = this.session.get();
    const cur = s.workspaces.find((w) => w.id === s.current);
    if (!s.user || cur?.local) return LOCAL_USER;
    return this.sync.get().members.find((m) => m.id === s.user!.id) ?? { id: s.user.id, name: s.user.name, handle: s.user.handle, email: s.user.email, role: (cur?.role ?? 'member') as Member['role'] };
  }

  members(): Member[] {
    const m = this.sync.get().members;
    if (!m.length) return [this.me];
    return m;
  }

  // ---------------- account ----------------

  /** whether this device is signed in: unknown until /api/me answers; 'required' means someone has to sign in */
  accountState = new Observable<'unknown' | 'ok' | 'required' | 'offline'>('unknown');

  /** how people can sign in on this server (loaded before anyone is signed in) */
  loginMethods = new Observable<LoginMethod[] | null>(null);
  /** whether app store reviewers can sign in here (worker/auth.ts) */
  reviewLogin = new Observable(false);

  /**
   * Ask the server who we are: an account session, or Cloudflare Access when the app sits behind it.
   * A missing or expired session is a 401 (or, behind Access, a redirect fetch can't follow).
   */
  async refreshAccount(): Promise<'ok' | 'required' | 'offline'> {
    try {
      // a workspace created or joined after asking isn't in the answer, and hasn't been lost
      const asked = new Set(this.session.get().workspaces.map((w) => w.id));
      const r = await fetch('/api/me', { redirect: 'manual', headers: { accept: 'application/json', 'X-Sage-Client': '1' } });
      if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403) {
        this.accountState.set('required');
        return 'required';
      }
      if (!r.ok) {
        this.accountState.set('offline');
        return 'offline';
      }
      const d = (await r.json()) as { user: User; workspaces: WorkspaceRef[]; auth: AuthInfo; instance?: Session['instance'] };
      const s = this.session.get();
      const locals = s.workspaces.filter((w) => w.local);
      const workspaces = [...d.workspaces, ...locals];
      // a different person on this device: forget the previous person (closing the workspace that's open
      // first — an open connection would block its deletion, and every later open behind it)
      if (s.user && s.user.id !== d.user.id) {
        await this.closeWorkspace();
        await this.forgetAccount(s, ...this.listed(s.user.id));
      }
      const current = s.user?.id === d.user.id && s.current && workspaces.some((w) => w.id === s.current) ? s.current : (workspaces[0]?.id ?? null);
      this.saveSession({ user: d.user, workspaces, current, auth: d.auth, instance: d.instance });
      this.applyRole();
      this.accountState.set('ok');
      // (from the session as it was until now: another check may have dealt with some already)
      if (s.user?.id === d.user.id) await this.dropRevoked(s.workspaces.filter((w) => !w.local && asked.has(w.id) && !d.workspaces.some((x) => x.id === w.id)));
      void upgradeReplicas(workspaces.filter(w => w.id !== current).map(w => w.id)).catch(() =>
        this.toast({ title: 'Offline encryption incomplete', message: 'Open each workspace to retry. Keep your browser data intact.', kind: 'error' }));
      return 'ok';
    } catch {
      this.accountState.set('offline');
      return 'offline'; // offline: keep working from the cached session and local replica
    }
  }

  /**
   * Load the sign-in methods. The server also names its public address: a browser that arrived on another
   * hostname (an old URL) moves there, where sign-in callbacks and cookies belong.
   */
  async loadLoginMethods(): Promise<LoginMethod[]> {
    try {
      const d = await (await fetch('/api/login-methods', { headers: { accept: 'application/json' } })).json() as { methods: LoginMethod[]; publicUrl: string | null; review?: boolean };
      if (d.publicUrl && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && new URL(d.publicUrl).origin !== location.origin) {
        location.replace(new URL(location.pathname + location.search + location.hash, d.publicUrl).href);
      }
      this.loginMethods.set(d.methods);
      this.reviewLogin.set(!!d.review);
      return d.methods;
    } catch {
      return this.loginMethods.get() ?? [];
    }
  }

  /**
   * Sign in, returning here afterwards. Without a method: the way this person signed in last time
   * (Cloudflare Access, or their first linked login), else the first one the server offers.
   */
  async signIn(method?: string) {
    const s = this.session.get();
    if (inApp) {
      // in the phone's browser, which has the person's logins; the app then opens this page again, signed in
      await this.flush().catch(() => {});
      this.markSigningIn();
      return signInThroughApp(method ?? s.auth?.methods[0]).finally(() => this.takeSigningIn());
    }
    if (!method && s.auth?.source === 'access') {
      this.markSigningIn();
      location.href = `/cdn-cgi/access/login?redirect_url=${encodeURIComponent(location.pathname + location.search)}`;
      return;
    }
    const provider = method ?? s.auth?.methods[0] ?? (this.loginMethods.get() ?? (await this.loadLoginMethods()))[0]?.id;
    if (!provider) throw new Error('No sign-in methods are set up on this server.');
    await this.flush().catch(() => {});
    const { authClient } = await import('./auth');
    const { data, error } = await authClient.signIn.social({ provider, callbackURL: location.pathname + location.search });
    if (error) throw new Error(error.message ?? 'Sign-in failed');
    if (data?.url) {
      this.markSigningIn();
      location.href = data.url;
    }
  }

  private markSigningIn() {
    try {
      sessionStorage.setItem(SS_SIGNING_IN, '1');
    } catch {
      // blocked: coming back starts blank, as any first visit does
    }
  }

  /** whether this page load is someone coming back from signing in (true once) */
  takeSigningIn(): boolean {
    try {
      const back = sessionStorage.getItem(SS_SIGNING_IN) !== null;
      sessionStorage.removeItem(SS_SIGNING_IN);
      return back;
    } catch {
      return false;
    }
  }

  /**
   * Sign out (of the account, of Cloudflare Access, or both) and drop what this device keeps for the account.
   * The server ends the sign-in first. Until it has, this browser could still open the account, so nothing is dropped.
   */
  async logout(confirmDiscard: (workspace: WorkspaceRef) => Promise<boolean>) {
    if (this.signingOut || !this.mayLeave()) return;
    const s = this.session.get();
    const active = s.workspaces.find(w => w.id === this.workspaceId);
    const saved = await this.flush().then(() => true, () => false);
    // A flush timeout, paused sync or a closed socket all resolve normally. Only the durable
    // queues tell us what signing out would throw away, including in a previous workspace.
    const cloud = [s, ...this.listed()].flatMap(x => x.workspaces).filter(w => !w.local);
    const pending = await Promise.all(cloud.map(w => hasPendingWork(w.id).catch(() => true)));
    const risk = active && !active.local && (!saved || this.opQueue.length || this.saving)
      ? active : cloud.find((_, i) => pending[i]);
    if (risk && !(await confirmDiscard(risk))) return;
    if (this.signingOut || this.session.get().user?.id !== s.user?.id || this.workspaceId !== (active?.id ?? null)) return;
    // what's typed while the server answers couldn't be synced any more: cloud workspaces only read until then
    this.signingOut = true;
    this.applyRole();
    const wait = this.toast({ title: 'Signing out…', ttl: 0 });
    try {
      const ended = await this.endSignIn(s);
      if (typeof ended === 'string') {
        this.toast(ended === 'access' ? {
          title: 'Sign in to Cloudflare Access to sign out',
          message: 'Your Access session has run out, but you’re still signed in to Sage. Reload to sign in to Access, then sign out again. Nothing was removed from this device.',
          kind: 'error', ttl: 0, action: { label: 'Reload', run: () => location.reload() },
        } : {
          title: 'You’re still signed in',
          message: 'Sage’s server didn’t confirm the sign-out, so nothing was removed from this device. Check your connection and try again.',
          kind: 'error', ttl: 0,
        });
        return;
      }
      await this.closeWorkspace();
      // (read again: a workspace may have been made or joined while the server answered)
      const all = this.listed();
      await this.forgetAccount(s, ...all);
      const locals = [...new Map(all.flatMap((x) => x.workspaces).filter((w) => w.local).map((w) => [w.id, w])).values()];
      this.saveSession({ user: null, workspaces: locals, current: locals[0]?.id ?? null });
      // (in the Android app Access's own page would be a dead end, and its cookie is already gone)
      location.href = inApp ? '/' : ended.next;
    } finally {
      this.signingOut = false;
      this.dismissToast(wait);
      this.applyRole();
    }
  }

  /** the server is ending this browser's sign-in */
  private signingOut = false;

  /**
   * End every sign-in this browser has: the account's, Cloudflare Access's, or one of each. Left alone, either
   * would open the account again. The server is asked first which it has, since another tab may have added one.
   * `next`: where to go afterwards. 'access': Access's session has run out, and until the person signs in to it
   * again it answers for everything behind it, ending the account's session included.
   */
  private async endSignIn({ user, auth: known }: Session): Promise<{ next: string } | 'access' | 'failed'> {
    const ask = (url: string) =>
      fetch(url, { redirect: 'manual', headers: { accept: 'application/json', 'X-Sage-Client': '1' }, signal: AbortSignal.timeout(SIGN_OUT_WAIT) }).catch(() => null);
    const r = await ask('/api/me');
    if (!r) return 'failed';
    const me = (await r.json().catch(() => null)) as { user?: User; auth?: AuthInfo; code?: string } | null;
    // signed out already, in another tab or by the server
    if (me?.code === 'signin_required') return { next: '/' };
    const auth = me?.auth ?? known;
    const behindAccess = auth?.source === 'access' || !!auth?.behindAccess;
    // (an answer without a code of Sage's own is Access's)
    const accessEnded = behindAccess && !me?.code && (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403);
    const hasAccount = (a?: AuthInfo) => a?.source === 'account' || a?.link?.source === 'account';
    if (accessEnded && [known, loadSession().auth].some(hasAccount)) return 'access';
    if (!auth || hasAccount(auth)) {
      if (!(await this.endSession().then(() => true, () => false))) return 'failed';
    }
    if (!behindAccess) return { next: '/' };
    // Access has a session of its own to end on its own domain too, and a page that says so
    const next = auth?.logout ?? ACCESS_LOGOUT;
    const out = await ask(next);
    // Should this fail, an Access sign-in linked to the account still opens it. One that isn't linked is another
    // person's: this account is signed out, and going to `next` tries Access again.
    const another = (auth?.source === 'account' && auth.link?.source === 'access') || (!!me?.user && me.user.id !== user?.id);
    return out?.ok || out?.type === 'opaqueredirect' || another ? { next } : 'failed';
  }

  /** end the account's session on the server, or throw */
  private async endSession() {
    const { authClient } = await import('./auth');
    const { error } = await authClient.signOut({ fetchOptions: { timeout: SIGN_OUT_WAIT } });
    if (error) throw new Error(error.message ?? 'The server didn’t end the session');
  }

  /** Everything this device keeps for an account: its API keys and its copies of workspaces. Workspaces kept only on this device aren't the account's. */
  private async forgetAccount(...sessions: Session[]) {
    for (const s of sessions) if (s.user) forgetKeys(s.user.id);
    for (const id of new Set(sessions.flatMap((s) => s.workspaces).filter((w) => !w.local).map((w) => w.id))) await this.deleteCopy(id);
  }

  /**
   * What the tabs on this device have listed: another may have joined a workspace, or signed someone else in,
   * since this one loaded. `user`: only what's that person's.
   */
  private listed(user?: string): Session[] {
    return [this.session.get(), loadSession()].filter((s) => !user || s.user?.id === user);
  }

  /** what deleting or resetting the account would take with it, to show before asking */
  async accountFootprint(): Promise<AccountFootprint> {
    const r = await fetch('/api/me/footprint', { headers: { accept: 'application/json' } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((d as { error?: string }).error ?? 'Couldn’t reach Sage. Try again when you’re online.');
    return d as AccountFootprint;
  }

  /**
   * Delete the account: the workspaces it owns (for everyone in them), its place in the others, its tokens
   * and agent connections, and its login. `reset` keeps the login: the next request makes a fresh account
   * with a new workspace and the tutorial. `confirm` is the person's handle, typed as a second confirmation.
   * Workspaces kept only on this device aren't part of the account and stay.
   */
  async deleteAccount(confirm: string, reset: boolean) {
    const s = this.session.get();
    // the server closes the owned workspaces' sync as it deletes them: this tab is leaving, so don't react to that
    this.leaving = true;
    const r = await fetch('/api/me', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm, reset }) }).catch(() => null);
    const d = await r?.json().catch(() => ({}));
    if (!r?.ok) {
      this.leaving = false;
      throw new Error((d as { error?: string } | undefined)?.error ?? 'Couldn’t reach Sage. Try again when you’re online.');
    }
    // the server has let go of everything: drop this device's copies (unsynced edits went with their workspaces)
    await this.flush().catch(() => {});
    await this.closeWorkspace();
    await this.forgetAccount(s, ...this.listed(s.user?.id));
    const locals = s.workspaces.filter((w) => w.local);
    this.saveSession({ user: null, workspaces: locals, current: null });
    // (the server has already deleted the login: this only clears the cookie)
    if (!reset) await this.endSession().catch(() => {});
    // start the app again from the top: signed out, or signed in to the fresh account
    location.href = '/';
  }

  /** deleting or resetting the account: the workspaces going away mustn't open others in the meantime */
  private leaving = false;

  /**
   * Delete a workspace for everyone in it (owners only; `confirm` is its name, typed as a second
   * confirmation, which the server checks too). A workspace kept only on this device just goes from here.
   */
  async deleteWorkspace(id: string, confirm: string) {
    const ref = this.session.get().workspaces.find((w) => w.id === id);
    if (!ref?.local) {
      const r = await fetch(`/api/workspaces/${id}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error ?? 'Couldn’t reach Sage. Try again when you’re online.');
    }
    await this.workspaceGone(id);
  }

  /**
   * Delete this device's copies of workspaces the server no longer lists for this person: they were removed, or
   * it was deleted. Only ever after a successful answer, so being offline or signed out keeps every copy.
   * Edits that never synced go too: the server wouldn't take them, and they're part of the copy.
   *
   * Only what this account's session listed. Other databases here can be someone's only copy: sage.tk.gg still
   * holds replicas from when it was the private deployment.
   */
  private async dropRevoked(lost: WorkspaceRef[]) {
    if (this.leaving) return;
    const open = this.session.get();
    // `open`: they were invited back since. `gone`: `forgetWorkspace` is dealing with it.
    const unfinished = new Map([...revoked(), ...lost].map((w) => [w.id, w]));
    for (const id of [...open.workspaces.map((w) => w.id), ...this.gone.keys()]) unfinished.delete(id);
    setRevoked([...unfinished.values()]);
    // several account checks can find out at once: each workspace is dealt with by the first
    const drop = [...unfinished.values()].filter((w) => !this.dropping.has(w.id));
    if (!drop.length) return;
    for (const w of drop) this.dropping.add(w.id);
    // an open copy can't be deleted: move to another workspace first
    if (drop.some((w) => w.id === this.workspaceId || w.id === this.opening?.id))
      await (open.current ? this.openWorkspace(open.current) : this.closeWorkspace()).catch(() => this.closeWorkspace());
    for (const { id, name } of drop) {
      const unsynced = await hasPendingWork(id).catch(() => false);
      await this.deleteCopy(id);
      setRevoked(revoked().filter((w) => w.id !== id));
      this.dropping.delete(id);
      this.toast({
        title: `You can’t open “${name}” any more`,
        message: `You were removed from it, or it was deleted, so its copy on this device was deleted too.${unsynced ? ' It held changes that hadn’t synced.' : ''}`,
        ttl: unsynced ? 0 : 10_000,
      });
    }
  }

  private dropping = new Set<string>();

  /** everything this device keeps about a workspace, with the keys and tokens its plugins kept here (src/plugins/settings.ts) */
  private async deleteCopy(id: string) {
    await deleteLocalDB(id).catch(() => {});
    for (const kind of ['recent', 'tasks', 'searches', 'picks']) localStorage.removeItem(`${storageNamespace}.${kind}.${id}`);
    for (const key of Object.keys(localStorage)) if (key.startsWith(`${storageNamespace}.plugin.${id}.`)) localStorage.removeItem(key);
  }

  private gone = new Map<string, Promise<void>>();

  /**
   * A workspace no longer exists: deleted here, or by its owner while this device had it open (its sync
   * closes with 'deleted'). Forget it on this device and move to another one. Both can happen at once, so
   * this runs once per workspace.
   */
  workspaceGone(id: string): Promise<void> {
    if (this.leaving) return Promise.resolve();
    let p = this.gone.get(id);
    if (!p) this.gone.set(id, (p = this.forgetWorkspace(id)));
    return p;
  }

  private async forgetWorkspace(id: string) {
    const name = this.session.get().workspaces.find((w) => w.id === id)?.name ?? 'The workspace';
    // the server no longer lists it, and gives someone left with no workspace a fresh one
    if (this.session.get().user) await this.refreshAccount();
    const s = this.session.get();
    const workspaces = s.workspaces.filter((w) => w.id !== id);
    const next = s.current && s.current !== id ? s.current : (workspaces[0]?.id ?? null);
    this.saveSession({ ...s, workspaces, current: next });
    // opening the next one releases this replica (an open connection would block deleting it)
    if (this.workspaceId === id) {
      if (next) await this.openWorkspace(next);
      else await this.closeWorkspace();
    }
    await this.deleteCopy(id);
    this.toast({ title: `${name} was deleted`, kind: 'success', ttl: 4000 });
  }

  createLocalWorkspace(name = 'My workspace') {
    const s = this.session.get();
    const w: WorkspaceRef = { id: 'local_' + uid(10), name, role: 'owner', local: true };
    this.saveSession({ ...s, workspaces: [...s.workspaces, w], current: w.id });
    return w;
  }

  /** a new synced workspace; `seed`: the starter content it begins with (the tutorial, as an account's first one does) */
  async createCloudWorkspace(name: string, seed: SeedSet | false = 'tutorial') {
    const d = await api<WorkspaceRef>('/api/workspaces', { method: 'POST', body: JSON.stringify({ name, seed }) });
    const s = this.session.get();
    this.saveSession({ ...s, workspaces: [...s.workspaces, d], current: d.id });
    return d;
  }

  /** upload a local-only workspace to the cloud; it becomes a synced workspace */
  async publishLocalWorkspace() {
    const s = this.session.get();
    const cur = s.workspaces.find((w) => w.id === s.current);
    if (!cur?.local || !s.user) throw new Error('Sign in first');
    const r = await fetch('/api/workspaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: cur.name, seed: false }) });
    const w = (await r.json()) as WorkspaceRef & { error?: string };
    if (!r.ok) throw new Error(w.error);
    // re-attribute the local user to the account, then upload all entity states
    const userId = s.user.id;
    this.ws.actor = { id: userId, name: s.user.name };
    this.ws.transact(() => {
      for (const p of this.store.pages.values()) if (p.journalUser === 'local') this.ws.updatePage(p.id, { journalUser: userId });
    });
    const states = this.store.allStates();
    for (let i = 0; i < states.length; i += 2000) {
      const res = await fetch(`/api/workspaces/${w.id}/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ states: states.slice(i, i + 2000) }) });
      if (!res.ok) throw new Error('Upload failed');
    }
    const oldId = cur.id;
    this.saveSession({ ...s, workspaces: [...s.workspaces.filter((x) => x.id !== oldId), w], current: w.id });
    await this.openWorkspace(w.id);
    await deleteLocalDB(oldId).catch(() => {});
  }

  // ---------------- workspace ----------------

  private releasing = false;
  private opening: { id: string | null; done: Promise<void> } | null = null;
  /** one workspace is taking another's place: between the two there's nothing to show, not even the sign-in page */
  switching = false;

  /**
   * Open a workspace replica. Idempotent for the same id (concurrent calls share one load). Going from one
   * workspace to another moves between them; `arrive` is for the first one, opened from the sign-in page.
   */
  openWorkspace(id: string, opts: { arrive?: boolean } = {}): Promise<void> {
    if (!this.session.get().workspaces.some(w => w.id === id)) {
      const stored = loadSession();
      if (!stored.workspaces.some(w => w.id === id)) return Promise.reject(new Error('Workspace not available'));
      // another tab joined it, or signed someone else in, since this one loaded: start again from what that one saved
      this.saveSession({ ...stored, current: id });
      location.reload();
      return Promise.resolve();
    }
    if (!this.opening && this.workspaceId === id && this.ready.get()) return Promise.resolve();
    if (!this.mayLeave()) return Promise.resolve();
    return this.transition(id, opts.arrive);
  }

  /** Serialize different destinations too. A slower open must never install its DB under a newer id. */
  private transition(id: string | null, arrive = false): Promise<void> {
    if (this.opening?.id === id) return this.opening.done;
    const previous = this.opening?.done;
    const done = (previous ?? Promise.resolve()).catch(() => {}).then(async () => {
      // an open that failed leaves the workspace it was leaving open, perhaps the one asked for now: reading its
      // copy again while it's being edited would lose those edits
      if (id !== null && this.workspaceId === id && this.ready.get()) return;
      const from = this.workspaceId;
      const switching = from !== null && from !== id;
      // Everything slow happens while the old workspace is still on screen and working: reading the next copy
      // from this device, and waiting for the server to have the last edits.
      const [next] = await Promise.all([id === null ? null : this.loadReplica(id), switching && id !== null ? this.flush(1000).catch(() => {}) : null]);
      const swap = async () => {
        // The editor was still live while waiting for the server. Seal the old replica and drain
        // any final keystrokes to its own outbox before releasing the DB or installing another one.
        this.switching = switching && id !== null;
        this.ready.set(false);
        this.releasing = true;
        await this.saveLocally().catch(() => {}); // openLocalDB reports write failures
        this.syncClient?.stop();
        this.syncClient = null;
        this.db?.close();
        this.workspaceId = null;
        this.releasing = false;
        if (next) await this.install(next, switching);
        this.switching = false;
      };
      const motion: Motion | null = id === null ? null : switching ? 'workspace' : arrive ? 'arrive' : null;
      const at = (w: string | null) => this.session.get().workspaces.findIndex((x) => x.id === w);
      await (motion ? move(motion, swap, at(id) < at(from) ? 'prev' : 'next') : swap());
    }).finally(() => {
      this.switching = false;
      if (this.opening?.done === done) this.opening = null;
    });
    this.opening = { id, done };
    return done;
  }

  /**
   * On a device that has nothing of this workspace yet, wait for its pages to arrive, so that the app opens with
   * them instead of empty. Not for long: a slow connection, or none, opens what there is.
   */
  async firstPages(wait = 2500) {
    if (this.store.pages.size) return;
    const waiting = () => ['connecting', 'syncing'].includes(this.sync.get().status);
    if (!waiting()) return;
    await new Promise<void>((resolve) => {
      const end = () => (clearTimeout(timer), stop(), resolve());
      const timer = setTimeout(() => end(), wait);
      const stop = this.sync.subscribe(() => !waiting() && end());
    });
  }

  /** stop syncing and release the open replica (so it can be deleted or another one opened) */
  closeWorkspace() {
    return this.transition(null);
  }

  /** read this device's copy of a workspace, touching nothing that's on screen */
  private async loadReplica(id: string) {
    const store = new Store();
    // another tab signed a different person in (or signed out) and is deleting this replica: start over
    const db = await openLocalDB(id, () => location.reload(), () => this.toast({
      title: 'This device could not save changes',
      message: 'Keep this tab open. Copy recent edits somewhere safe before reloading and check available storage.',
      kind: 'error', ttl: 0,
    }));
    const cid = clientId();
    const states = await db.loadAll();
    const members = (await db.getMeta<Member[]>('members')) ?? [];
    // Observe persisted clocks before the first offline edit, even after the wall clock moved
    // backwards. Tabs share a device id but must never issue identical field timestamps.
    const clock = new HLC(cid + '-' + uid(6));
    store.observer = t => clock.observe(t);
    store.mergeStates(states, 'load');
    return { id, store, db, cid, clock, members, empty: !states.length };
  }

  /** make a loaded copy the open workspace */
  private async install({ id, store, db, cid, clock, members, empty }: Awaited<ReturnType<App['loadReplica']>>, switching: boolean) {
    const s = this.session.get();
    if (s.current !== id) this.saveSession({ ...s, current: id });
    const ref = this.session.get().workspaces.find((w) => w.id === id);
    this.workspaceId = id;
    this.store = store;
    this.db = db;
    this.sync.set({ status: ref?.local ? 'local' : 'connecting', pending: 0, peers: [], members, you: null, workspaceName: ref?.name ?? '', diag: null });

    const me = this.me;
    this.ws = new Workspace(store, clock, { id: me.id, name: me.name }, (ops) => this.onLocalOps(ops), () => this.members(),
      () => this.releasing || this.store !== store || this.workspaceId !== id);

    this.applyRole();
    if (ref?.local && empty) {
      seedWorkspace(this.ws);
    } else if (ref?.local) {
      ensureAgentsCollection(new Workspace(store, clock, this.ws.actor, ops => this.onLocalOps(ops)));
    }

    if (!ref?.local) {
      this.syncClient = new SyncClient(id, store, db, cid, {
        status: (status, detail) => {
          this.sync.update({ status, detail, pending: this.syncClient?.pending ?? 0 });
          // the server is answering again: so is the account check that failed while it wasn't
          if (status === 'synced' && this.accountState.get() === 'offline') void this.refreshAccount();
        },
        members: (m, you) => {
          this.sync.update({ members: m, ...(you ? { you } : {}) });
          db.setMeta('members', m);
          const session = this.session.get();
          const role = you?.role ?? m.find(member => member.id === session.user?.id)?.role;
          if (role && session.workspaces.some(w => w.id === id && w.role !== role)) {
            this.saveSession({ ...session, workspaces: session.workspaces.map(w => w.id === id ? { ...w, role } : w) });
            this.applyRole();
          }
          if (you) this.ws.actor = { id: you.id, name: you.name };
        },
        presence: (peers) => this.sync.update({ peers }),
        workspace: (w) => this.sync.update({ workspaceName: w.name }),
        removed: () => {
          if (this.workspaceId !== id) return;
          this.ws.readOnly = true;
          this.readOnly.set(true);
          // the account check confirms it, moves to another workspace and deletes this copy; ask until it answers
          const confirm = async () => {
            if (this.workspaceId === id && (await this.refreshAccount()) === 'offline') setTimeout(() => void confirm(), 30_000);
          };
          void confirm();
        },
        deleted: () => void this.workspaceGone(id),
        diag: (diag) => this.sync.update({ diag }),
        unauthorized: () => this.toast({ title: 'Signed out', message: 'Your edits are saved on this device. Sign in again to sync.', kind: 'error', ttl: 0 }),
        // left in the queue, the old dates would win over anything written since
        redated: (limit) => (this.opQueue = this.opQueue.filter((op) => HLC.parse(op.t).wall <= limit)),
        refused: (why) => this.toast({
          title: 'Some edits weren’t synced',
          message: why === 'read_only' ? 'You can only read this workspace now, so your latest edits are only on this device. Copy anything you need to keep.' : 'Sage’s server couldn’t store them, so they’re only on this device. Copy anything you need to keep.',
          kind: 'error', ttl: 0,
        }),
      }, this.ws.clock);
      await this.syncClient.start();
    }

    // switching workspaces starts on today's journal; the first open keeps the route (deep links, reloads)
    if (switching) this.ui.update({ panels: [{ id: uid(6), route: { kind: 'journal' }, back: [], fwd: [] }], active: 0, editing: null, selection: null });
    else this.ui.update({ editing: null, selection: null });
    this.ready.set(true);
    this.hooks.dispatchEvent(new Event('workspace'));
  }

  /** a Workspace acting as another actor (e.g. the in-app agent) over the same replica */
  workspaceAs(actor: { id: string; name: string; isAgent?: boolean }): Workspace {
    // Check at write time. Permissions can change while a tool call is in flight.
    const owner = this.ws;
    return new Workspace(this.store, owner.clock, actor, ops => this.onLocalOps(ops), () => this.members(),
      () => this.ws !== owner || owner.readOnly);
  }

  /** read-only members can look but not change anything (enforced in the Workspace API and on the server) */
  applyRole() {
    const s = this.session.get();
    const role = s.workspaces.find((w) => w.id === this.workspaceId)?.role;
    const ro = (role !== 'owner' && role !== 'admin' && role !== 'member') || (this.signingOut && !this.isLocal());
    if (this.ws) this.ws.readOnly = ro;
    this.readOnly.set(ro);
  }

  private onLocalOps(ops: Op[]) {
    for (const o of ops) this.persistQueue.set(o.k + ':' + o.id, { k: o.k, id: o.id });
    this.opQueue.push(...ops);
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => this.persist(), 120);
  }

  /** The tail of the write queue, and every batch not yet handed to the sync client. */
  private saving: Promise<void> | null = null;
  private savingOps = new Set<Op[]>();

  private persist(): Promise<void> {
    this.persistTimer = null;
    const touched = [...this.persistQueue.values()];
    this.persistQueue.clear();
    const ops = coalesceOps(this.opQueue);
    this.opQueue = [];
    const { db, store, syncClient } = this;
    const write = async () => {
      await db.putStates(touched.map((t) => store.state(t.k, t.id)!).filter(Boolean), syncClient ? ops : undefined);
      if (syncClient && this.syncClient === syncClient) {
        syncClient.nudge(ops);
        this.sync.update({ pending: syncClient.pending });
      }
    };
    const saving = (this.saving ?? Promise.resolve()).catch(() => {}).then(write);
    this.savingOps.add(ops);
    this.saving = saving;
    void saving.finally(() => {
      this.savingOps.delete(ops);
      if (this.saving === saving) this.saving = null;
    }).catch(() => {});
    return saving;
  }

  /**
   * The page is being hidden or closed: send the server what it may not have yet while the page can still
   * send anything (synchronously: it may not get to finish an IndexedDB write), then save and push as usual.
   */
  leave() {
    this.syncClient?.leave([...this.savingOps, this.opQueue].flat());
    void this.flush();
  }

  /**
   * Write pending changes to this device now, and send them to the server rather than at the next pause in
   * editing: before leaving the page or the workspace, and before asking the server to act on what was just
   * written. Waits up to `wait` ms for the server to have them (the outbox keeps them either way).
   */
  async flush(wait = 3000) {
    const client = this.syncClient;
    await this.saveLocally();
    if (client && this.syncClient === client) await Promise.race([client.pushNow(), new Promise((r) => setTimeout(r, wait))]);
  }

  private async saveLocally() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      await this.persist();
    } else await this.saving;
  }

  /** Pause or resume background syncing (airplane mode); local edits stay durable in IndexedDB until resumed. */
  togglePauseSync(): boolean {
    if (!this.syncClient) return false;
    if (this.syncClient.isPaused) {
      this.syncClient.resume();
      this.toast({ title: 'Syncing resumed', ttl: 1800 });
      return false;
    }
    this.syncClient.pause();
    this.toast({ title: 'Syncing paused — changes stay on this device until resumed', ttl: 2600 });
    return true;
  }

  // ---------------- navigation ----------------

  // Forms that require an explicit approval before their edits take effect.
  readonly unsavedPanels = new Set<string>();

  private mayLeave(panel?: Panel) {
    const dirty = panel ? this.unsavedPanels.has(panel.id) : this.unsavedPanels.size > 0;
    return !dirty || window.confirm('Discard unsaved changes to your personal agent?');
  }

  get activePanel(): Panel {
    const u = this.ui.get();
    return u.panels[Math.min(u.active, u.panels.length - 1)];
  }

  navigate(route: Route, opts: { aside?: boolean; panel?: number; replace?: boolean } = {}) {
    const current = this.ui.get();
    const index = (opts.panel ?? current.active) + (opts.aside && !isNarrow() ? 1 : 0);
    const dest = current.panels[index];
    if (dest && !this.mayLeave(dest)) return false;
    this.lastNavKind = 'push';
    if (route.kind === 'journal' && route.date === undefined) route = { kind: 'journal', date: todayIso() };
    this.show(this.ui.get().panels[opts.panel ?? this.ui.get().active]?.route, route, (u) => {
      const panels = [...u.panels];
      let idx = opts.panel ?? u.active;
      // a phone shows one panel: "open aside" opens in place
      if (opts.aside && !isNarrow()) {
        if (panels.length > idx + 1) {
          idx = idx + 1;
        } else {
          panels.push({ id: uid(6), route, back: [], fwd: [] });
          return { ...u, panels, active: panels.length - 1, editing: null, selection: null };
        }
      }
      const p = panels[idx];
      if (!p) return u;
      // The picker is an empty panel, not a destination in Back history.
      panels[idx] = opts.replace || p.route.kind === 'pick-page' ? { ...p, route } : { ...p, route, back: [...p.back.slice(-50), p.route], fwd: [] };
      // on phones the sidebar is an overlay: get it out of the way once something is opened
      return { ...u, panels, active: idx, editing: null, selection: null, sidebar: isNarrow() ? false : u.sidebar };
    });
    if (route.kind === 'page') {
      this.rememberRecent(route.pageId);
      this.hooks.dispatchEvent(new CustomEvent('page.open', { detail: { pageId: route.pageId } }));
    }
  }

  /** recently opened pages (most recent first), per workspace, kept on this device */
  recentPages(): string[] {
    try {
      return JSON.parse(localStorage.getItem(`${storageNamespace}.recent.` + this.workspaceId) ?? '[]');
    } catch {
      return [];
    }
  }

  /** what was picked from the palette for what was typed, per workspace, kept on this device (`shared/jump.ts`) */
  palettePicks(): Pick[] {
    try {
      return parsePicks(localStorage.getItem(`${storageNamespace}.picks.` + this.workspaceId));
    } catch {
      return [];
    }
  }

  rememberPick(typed: string, id: string) {
    try {
      localStorage.setItem(`${storageNamespace}.picks.` + this.workspaceId, JSON.stringify(addPick(this.palettePicks(), typed, id)));
    } catch {
      // storage full or blocked: the palette just doesn't learn this one
    }
  }

  private rememberRecent(pageId: string) {
    const list = [pageId, ...this.recentPages().filter((x) => x !== pageId)].slice(0, 30);
    localStorage.setItem(`${storageNamespace}.recent.` + this.workspaceId, JSON.stringify(list));
  }

  openPage(pageId: string, opts: { aside?: boolean; focus?: string | null; panel?: number } = {}) {
    this.navigate({ kind: 'page', pageId, focus: opts.focus ?? null }, opts);
  }

  /** put a place on screen: at once, except where going there is a move of its own (`paneMove`) */
  private show(from: Route | undefined, to: Route | undefined, next: (u: UIState) => UIState) {
    const pane = to && paneMove(from, to);
    if (pane) void move('pane', () => this.ui.set(next), pane);
    else this.ui.set(next);
  }

  back(panelIdx = this.ui.get().active) {
    this.lastNavKind = 'history';
    const at = this.ui.get().panels[panelIdx];
    if (at?.back.length && !this.mayLeave(at)) return false;
    this.show(at?.route, at?.back[at.back.length - 1], (u) => {
      const p = u.panels[panelIdx];
      if (!p?.back.length) return u;
      const panels = [...u.panels];
      panels[panelIdx] = { ...p, route: p.back[p.back.length - 1], back: p.back.slice(0, -1), fwd: [p.route, ...p.fwd] };
      return { ...u, panels, editing: null };
    });
  }

  forward(panelIdx = this.ui.get().active) {
    this.lastNavKind = 'history';
    const at = this.ui.get().panels[panelIdx];
    if (at?.fwd.length && !this.mayLeave(at)) return false;
    this.show(at?.route, at?.fwd[0], (u) => {
      const p = u.panels[panelIdx];
      if (!p?.fwd.length) return u;
      const panels = [...u.panels];
      panels[panelIdx] = { ...p, route: p.fwd[0], fwd: p.fwd.slice(1), back: [...p.back, p.route] };
      return { ...u, panels, editing: null };
    });
  }

  /** fold or open the sidebar. Dragging its edge sets `sidebar` directly: there the edge follows the pointer. */
  toggleSidebar(open = !this.ui.get().sidebar) {
    if (open === this.ui.get().sidebar) return;
    const change = () => this.ui.update({ sidebar: open });
    // a phone's is a drawer over the page, which slides as it is (styles.css)
    if (isNarrow()) change();
    else void move('sidebar', change);
  }

  closePanel(idx: number) {
    if (!this.mayLeave(this.ui.get().panels[idx])) return;
    this.ui.set((u) => {
      if (u.panels.length <= 1) return u;
      const panels = u.panels.filter((_, i) => i !== idx);
      const moveLeft = idx < u.active || (idx === u.active && u.panels[idx]?.route.kind === 'pick-page');
      const active = moveLeft ? Math.max(0, u.active - 1) : Math.min(u.active, panels.length - 1);
      return { ...u, panels, active };
    });
  }

  splitPanel(idx = this.ui.get().active) {
    if (isNarrow()) return; // one panel fits on a phone
    this.ui.set((u) => {
      if (!u.panels[idx]) return u;
      const panels = [...u.panels];
      panels.splice(idx + 1, 0, { id: uid(6), route: { kind: 'pick-page' }, back: [], fwd: [] });
      return { ...u, panels, active: idx + 1, editing: null, selection: null };
    });
  }

  swapPanel(idx: number) {
    this.ui.set((u) => {
      if (idx + 1 >= u.panels.length) return u;
      const panels = [...u.panels];
      [panels[idx], panels[idx + 1]] = [panels[idx + 1], panels[idx]];
      return { ...u, panels, active: idx + 1 };
    });
  }

  setActivePanel(idx: number) {
    if (this.ui.get().active !== idx) this.ui.update({ active: idx });
  }

  // ---------------- editing focus ----------------

  private privateEditors = new Map<string, Workspace>();

  registerPrivateEditor(key: string, ws: Workspace) {
    if (!isPrivateOutline(key) || ws === this.ws) throw new Error('Expected a private outline.');
    this.privateEditors.set(key, ws);
    return () => {
      this.privateEditors.delete(key);
      const { editing, selection } = this.ui.get();
      if (editing?.key === key) this.stopEditing();
      if (selection?.key === key) this.ui.update({ selection: null });
    };
  }

  editorWorkspace(key: string): Workspace {
    if (!isPrivateOutline(key)) return this.ws;
    // A delayed editor command must never fall through to the shared replica.
    const ws = this.privateEditors.get(key);
    if (!ws) throw new Error('This private editor has closed.');
    return ws;
  }

  edit(key: string, blockId: string, caret?: number, focus?: number, goal?: Editing['goal']) {
    this.focusEditor({ key, blockId, caret, focus, goal });
  }

  /** Select a table's cell, or edit it. */
  editCell(key: string, blockId: string, cell: CellSpot, caret?: number) {
    this.focusEditor({ key, blockId, cell, caret });
  }

  private focusEditor(editing: Editing) {
    this.ui.update({ editing: { ...editing, seq: ++this.editSeq }, selection: null });
    if (isPrivateOutline(editing.key)) return;
    const b = this.store.block(editing.blockId);
    if (b) this.syncClient?.presence(b.pageId, editing.blockId);
  }

  private editPositions = new WeakMap<Change, { before: Editing; after: Editing }>();

  /** Keep both selections locally for the lifetime of an individual undo step. */
  recordEdit<T>(before: Editing, run: () => T, end?: Editing, group?: string): T {
    const { result, change } = this.editorWorkspace(before.key).record(run, group);
    const after = end ?? this.ui.get().editing;
    if (change && after?.key === before.key) {
      const start = this.editPositions.get(change)?.before ?? before;
      this.editPositions.set(change, { before: start, after });
    }
    return result;
  }

  stopEditing() {
    if (this.ui.get().editing) this.ui.update({ editing: null });
  }

  select(key: string, ids: string[], anchor?: string) {
    this.ui.update({ selection: ids.length ? { key, ids, anchor: anchor ?? ids[0] } : null, editing: null });
  }

  presencePage(pageId: string | null) {
    this.syncClient?.presence(pageId, null);
  }

  // ---------------- toasts ----------------

  /** Tie the toast to the operation it describes, even after typing or switching workspaces. */
  undoOnly(change: Change | null, then?: () => void) {
    return {
      label: 'Undo',
      run: () => {
        if (!change || !this.ws.revert(change)) this.toast({ title: 'Nothing to undo: it has been changed since', ttl: 3000 });
        else then?.();
      },
    };
  }

  /** Undo (or redo) the last change. When it changed a page no panel is showing, say which, with a way to
      go there: otherwise ⌘Z on one page silently changes another one. */
  undo(redo = false): boolean {
    const { editing, selection } = this.ui.get();
    const key = editing?.key ?? selection?.key;
    if (!key && this.activePanel?.route.kind === 'personal-agent') return false;
    const ws = key ? this.editorWorkspace(key) : this.ws;
    if (!(redo ? ws.redo() : ws.undo())) {
      if (ws.replayConflict) this.toast({ title: redo ? 'Couldn’t redo this change' : 'Couldn’t undo this change', message: 'Newer edits or comments would be lost.' });
      return false;
    }
    const positions = ws.replayedChange && this.editPositions.get(ws.replayedChange);
    if (positions) {
      const from = redo ? positions.before : positions.after;
      const to = redo ? positions.after : positions.before;
      const active = this.ui.get().editing;
      // Undo is workspace-wide. Don't pull someone back from another line or panel.
      if (active?.key === from.key && active.blockId === from.blockId && ws.store.block(to.blockId)) {
        // a cell that's selected stays selected, rather than opening because it was being typed in then
        const cell = to.cell && { ...to.cell, fresh: undefined, typing: to.cell.typing && active.cell?.typing };
        this.focusEditor({ ...to, cell, restore: true });
      }
    }
    if (ws !== this.ws) return true;
    const shown = (pid: string) => {
      const pg = this.store.pages.get(pid);
      return this.ui.get().panels.some(({ route: r }) =>
        r.kind === 'page' ? r.pageId === pid : r.kind === 'journal' ? !!pg?.journalDate : r.kind === 'collection' ? pg?.collectionId === r.collectionId : false,
      );
    };
    // undoing a page's creation leaves an empty record behind, not a page to name or to show
    const touched = ws.replayedPages.filter((pid) => this.store.pages.get(pid)?.collectionId);
    const where = touched.length && !touched.some(shown) ? this.store.pages.get(touched[0])! : null;
    if (where) {
      const title = where.journalDate ? journalTitle(where.journalDate) : where.title || 'Untitled';
      // one step can reach many pages (renaming a tag): name the first and count the rest
      const more = touched.length - 1;
      const others = more ? ` and ${more.toLocaleString()} other page${more === 1 ? '' : 's'}` : '';
      this.toast({ title: `${redo ? 'Redid' : 'Undid'} a change in “${title}”${others}`, ttl: 6000, action: { label: 'Show', run: () => this.openPage(where.id) } });
    }
    return true;
  }

  redo(): boolean {
    return this.undo(true);
  }

  toast(t: Omit<Toast, 'id'>) {
    const id = uid(6);
    this.ui.update({ toasts: [...this.ui.get().toasts.slice(-4), { ...t, id }] });
    const ttl = t.ttl ?? 4000;
    if (ttl > 0) setTimeout(() => this.dismissToast(id), ttl);
    return id;
  }

  dismissToast(id: string) {
    this.ui.update({ toasts: this.ui.get().toasts.filter((t) => t.id !== id) });
  }

  setTheme(theme: string) {
    this.ui.update({ theme });
  }

  /**
   * Send one file and wait for it (the importer). Files people attach go through `attach` in uploads.ts,
   * which shows them at once and keeps them through going offline.
   */
  async uploadFile(file: File): Promise<{ url: string; name: string; type: string }> {
    const refused = uploadRefusal(file);
    if (refused) throw new Error(refused);
    const ref = this.session.get().workspaces.find((w) => w.id === this.workspaceId);
    if (ref?.local) {
      // local-only workspaces keep files inline as data URLs
      const url = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.onerror = rej;
        r.readAsDataURL(file);
      });
      return { url, name: file.name, type: file.type };
    }
    const r = await fetch(`/api/workspaces/${this.workspaceId}/files?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file });
    const d = (await r.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!r.ok) throw new Error(d.error ?? 'Upload failed');
    return d;
  }

  isLocal() {
    const s = this.session.get();
    return !!s.workspaces.find((w) => w.id === s.current)?.local;
  }
}

/**
 * Drop writes that a later write to the same entity fully supersedes (e.g. typing produces one op
 * per keystroke). Ops are only dropped, never merged, so every field keeps its exact clock.
 */
export const app = new App();
Object.assign(window, { sage: app, [storageNamespace]: app });
