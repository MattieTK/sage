// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { AI_KEY, anthropicKeySlot, openAIKeySlot } from '../src/ai/config';
import { App, app as main, type AuthInfo } from '../src/client/app';
import { authClient } from '../src/client/auth';
import { openLocalDB } from '../src/client/db';
import { SyncClient } from '../src/client/sync';
import { attach, uploads } from '../src/client/uploads';

vi.mock('../src/client/auth', () => ({ authClient: { signOut: vi.fn(async () => ({ data: { success: true }, error: null })) } }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const signedInAs = (auth: Partial<AuthInfo>, user = 'ada') => Response.json({ user: { id: user }, auth: { source: 'account', methods: [], image: null, groups: [], idp: null, logout: null, ...auth } });

async function setup(id: string, app = new App()) {
  vi.stubGlobal('location', { href: '', reload: vi.fn() });
  vi.stubGlobal('fetch', async () => signedInAs({}));
  vi.spyOn(SyncClient.prototype, 'start').mockResolvedValue();
  app.session.set({
    user: { id: 'ada', name: 'Ada', email: '', handle: 'ada' }, current: id,
    workspaces: [
      { id, name: 'Active', role: 'owner' },
      { id: id + '-other', name: 'Other', role: 'member' },
      { id: id + '-local', name: 'Local', role: 'owner', local: true },
    ],
  });
  await app.openWorkspace(id);
  return app;
}

it('keeps paused edits and the open session on cancel', async () => {
  const app = await setup('paused');
  app.syncClient!.pause();
  app.ws.createCollection({ name: 'Offline' });
  const cancel = vi.fn(async () => false);
  await app.logout(cancel);
  expect(cancel).toHaveBeenCalledOnce();
  expect(app.ready.get()).toBe(true);
  expect(app.session.get().user?.id).toBe('ada');
  expect((await app.db.pendingOps())[0].op.f.name).toBe('Offline');
  await app.closeWorkspace();
});

it('checks uploads in inactive cloud workspaces before clearing them', async () => {
  const app = await setup('upload');
  const other = await openLocalDB('upload-other');
  await other.putUpload({ id: 'file', name: 'notes', workspaceId: 'upload-other', url: '', type: 'text/plain', size: 3, blob: new Blob(['abc']), createdAt: 1 });
  other.close();
  const cancel = vi.fn(async () => false);
  await app.logout(cancel);
  expect(cancel).toHaveBeenCalledWith(expect.objectContaining({ id: 'upload-other' }));
  const db = await openLocalDB('upload-other');
  expect(await db.uploads()).toHaveLength(1);
  db.close();
  await app.closeWorkspace();
});

it('allows explicit discard and retains device-only workspaces', async () => {
  const app = await setup('discard');
  app.ws.createCollection({ name: 'Not synced' });
  const discard = vi.fn(async () => true);
  await app.logout(discard);
  expect(discard).toHaveBeenCalledOnce();
  expect(app.session.get().user).toBeNull();
  expect(app.session.get().current).toBe('discard-local');
  expect((await indexedDB.databases()).some(d => d.name === 'sage-discard')).toBe(false);
});

it('does not prompt for synced workspaces or remove local-only data', async () => {
  const app = await setup('synced');
  const local = await openLocalDB('synced-local');
  await local.setMeta('keep', 42);
  local.close();
  const cancel = vi.fn(async () => false);
  await app.logout(cancel);
  expect(cancel).not.toHaveBeenCalled();
  expect(app.session.get().user).toBeNull();
  const db = await openLocalDB('synced-local');
  expect(await db.getMeta('keep')).toBe(42);
  db.close();
});

/** what this browser holds for ada, for someone else and for a workspace that never left this device */
function fillStorage(id: string) {
  const ada = [anthropicKeySlot('ada'), openAIKeySlot('ada'), `sage.plugin.${id}.plugin:p1`, `sage.plugin.${id}-other.coll:c1`, `sage.searches.${id}`, `sage.picks.${id}-other`];
  const kept = [anthropicKeySlot('bea'), `sage.plugin.${id}-local.plugin:p1`, `sage.searches.${id}-local`];
  for (const key of [...ada, ...kept]) localStorage.setItem(key, 'x');
  const left = (keys: string[]) => keys.filter(key => localStorage.getItem(key) !== null);
  return { ada: () => left(ada), kept: () => left(kept), all: { ada, kept } };
}

it('signing out clears the account’s API keys, plugin tokens and searches, and nobody else’s', async () => {
  const app = await setup('clear');
  const storage = fillStorage('clear');
  await app.logout(async () => false);
  expect(storage.ada()).toEqual([]);
  expect(storage.kept()).toEqual(storage.all.kept);
});

it('so does someone else signing in here', async () => {
  const app = await setup('switch');
  const storage = fillStorage('switch');
  vi.stubGlobal('fetch', async () => Response.json({ user: { id: 'bea', name: 'Bea', email: '', handle: 'bea' }, workspaces: [], auth: {} }));
  expect(await app.refreshAccount()).toBe('ok');
  expect(app.session.get().user?.id).toBe('bea');
  expect(storage.ada()).toEqual([]);
  expect(storage.kept()).toEqual(storage.all.kept);
});

it('and deleting the account', async () => {
  const app = await setup('delete');
  const storage = fillStorage('delete');
  vi.stubGlobal('fetch', async () => Response.json({ ok: true }));
  await app.deleteAccount('ada', false);
  expect(storage.ada()).toEqual([]);
  expect(storage.kept()).toEqual(storage.all.kept);
});

it.each([
  ['refuses', async () => ({ data: null, error: { status: 500 } })],
  ['can’t be reached', async () => { throw new TypeError('offline'); }],
])('stays signed in with everything in place, and says so, when the server %s', async (_, answer) => {
  const app = await setup('failed');
  const storage = fillStorage('failed');
  const page = app.ws.createPage({ collectionId: app.ws.createCollection({ name: 'Notes' }).id, title: 'Typed before' });
  const toast = vi.spyOn(app, 'toast');
  vi.mocked(authClient.signOut).mockImplementationOnce(answer as never);
  await app.logout(async () => true);
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'You’re still signed in', kind: 'error' }));
  expect(app.session.get().user?.id).toBe('ada');
  expect(app.workspaceId).toBe('failed');
  expect(app.ready.get()).toBe(true);
  expect(app.store.page(page.id)?.title).toBe('Typed before');
  expect(storage.ada()).toEqual(storage.all.ada);
  expect(location.href).toBe('');
  expect(app.readOnly.get()).toBe(false);
  await app.closeWorkspace();
});

const LOGOUT = '/cdn-cgi/access/logout';
const redirected = { ok: false, type: 'opaqueredirect', status: 0, json: async () => { throw new SyntaxError('no body'); } } as unknown as Response;
/** signed in behind Cloudflare Access; `answers` says what each address gives back, `known` what this tab last heard */
async function behindAccess(id: string, auth: Partial<AuthInfo>, answers: Record<string, () => Response>, known = auth) {
  const app = await setup(id);
  const full = (a: Partial<AuthInfo>) => ({ methods: [], image: null, groups: [], idp: null, logout: LOGOUT, behindAccess: true, ...a }) as never;
  app.session.set({ ...app.session.get(), auth: full(known) });
  answers = { '/api/me': () => signedInAs(full(auth)), ...answers };
  const asked: string[] = [];
  vi.mocked(authClient.signOut).mockClear();
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    const answer = answers[url]?.();
    if (!answer) throw new TypeError('Failed to fetch');
    return answer;
  });
  return { app, asked, toast: vi.spyOn(app, 'toast') };
}
const titles = (toast: { mock: { calls: { title: string }[][] } }) => toast.mock.calls.map(([t]) => t.title);

it.each([['answers', () => new Response('Signed out')], ['redirects', () => redirected]])('ends a Cloudflare Access session before anything goes, when its logout %s', async (_, answer) => {
  let copies: (string | undefined)[] = [];
  const { app } = await behindAccess('access', { source: 'access' }, {});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/me') return signedInAs({ source: 'access', logout: LOGOUT, behindAccess: true });
    expect([url, init.redirect]).toEqual([LOGOUT, 'manual']);
    copies = (await indexedDB.databases()).map(d => d.name);
    return answer();
  });
  await app.logout(async () => false);
  expect(copies).toContain('sage-access');
  expect((await indexedDB.databases()).map(d => d.name)).not.toContain('sage-access');
  expect(app.session.get().user).toBeNull();
  expect(authClient.signOut).not.toHaveBeenCalled();
  expect(location.href).toBe(LOGOUT);
});

it.each([['offline', {}], ['refused', { [LOGOUT]: () => new Response('', { status: 500 }) }]])('keeps everything when Access can’t end its session: %s', async (_, answers) => {
  const { app, toast } = await behindAccess('kept', { source: 'access' }, answers);
  const storage = fillStorage('kept');
  await app.logout(async () => true);
  expect(titles(toast)).toContain('You’re still signed in');
  expect(app.session.get().user?.id).toBe('ada');
  expect(storage.ada()).toEqual(storage.all.ada);
  expect(location.href).toBe('');
  await app.closeWorkspace();
});

it('ends an account’s session too when this browser has one beside Access', async () => {
  const { app, asked } = await behindAccess('both', { source: 'access', link: { source: 'account', email: '', method: 'github', takenBy: null } }, { [LOGOUT]: () => redirected });
  await app.logout(async () => false);
  expect(authClient.signOut).toHaveBeenCalledOnce();
  expect(asked).toEqual(['/api/me', LOGOUT]);
  expect(app.session.get().user).toBeNull();
});

it('ends an account’s session another tab added since this one looked', async () => {
  const { app } = await behindAccess('added', { source: 'account' }, { [LOGOUT]: () => redirected }, { source: 'access' });
  await app.logout(async () => false);
  expect(authClient.signOut).toHaveBeenCalledOnce();
  expect(location.href).toBe(LOGOUT);
});

it.each([
  ['a redirect', () => redirected],
  ['a 401 of its own', () => new Response('', { status: 401 })],
])('says to sign in to Access again when its session ran out before the account’s: %s', async (_, answer) => {
  const { app, asked, toast } = await behindAccess('expired', { source: 'account' }, { '/api/me': answer });
  await app.logout(async () => true);
  expect(titles(toast)).toContain('Sign in to Cloudflare Access to sign out');
  expect(authClient.signOut).not.toHaveBeenCalled();
  expect(asked).toEqual(['/api/me']);
  expect(app.session.get().user?.id).toBe('ada');
  await app.closeWorkspace();
});

it.each([
  ['a redirect', () => redirected],
  ['a refusal', () => new Response('Cloudflare Access required', { status: 403 })],
])('still signs out of Access alone once its session has run out: %s', async (_, answer) => {
  const { app, toast } = await behindAccess('alone', { source: 'access' }, { '/api/me': answer, [LOGOUT]: () => new Response('Signed out') });
  const storage = fillStorage('alone');
  await app.logout(async () => true);
  expect(titles(toast)).toEqual(['Signing out…']);
  expect(app.session.get().user).toBeNull();
  expect(storage.ada()).toEqual([]);
  expect(location.href).toBe(LOGOUT);
});

it('doesn’t when another tab has signed in to an account, which Access now hides', async () => {
  const { app, toast } = await behindAccess('hidden', { source: 'access' }, { '/api/me': () => redirected, [LOGOUT]: () => redirected });
  localStorage.setItem('sage.session', JSON.stringify({ ...app.session.get(), auth: { source: 'account' } }));
  await app.logout(async () => true);
  expect(titles(toast)).toContain('Sign in to Cloudflare Access to sign out');
  expect(app.session.get().user?.id).toBe('ada');
  await app.closeWorkspace();
});

it('clears this device when the server says nobody is signed in any more', async () => {
  const { app } = await behindAccess('nobody', { source: 'access' }, { '/api/me': () => Response.json({ code: 'signin_required' }, { status: 401 }) });
  const storage = fillStorage('nobody');
  await app.logout(async () => true);
  expect(app.session.get().user).toBeNull();
  expect(storage.ada()).toEqual([]);
  expect(location.href).toBe('/');
});

it('goes by what it last heard when the server can’t say who is signed in', async () => {
  const { app } = await behindAccess('unsure', { source: 'access' }, { '/api/me': () => Response.json({ code: 'server_error' }, { status: 500 }), [LOGOUT]: () => redirected });
  await app.logout(async () => true);
  expect(app.session.get().user).toBeNull();
  expect(location.href).toBe(LOGOUT);
});

// the account's session has ended by the time Access's logout fails
it('still signed in: when the Access sign-in left is linked to the same person', async () => {
  const { app, toast } = await behindAccess('linked', { source: 'account', link: null }, {});
  const storage = fillStorage('linked');
  await app.logout(async () => true);
  expect(authClient.signOut).toHaveBeenCalledOnce();
  expect(titles(toast)).toContain('You’re still signed in');
  expect(storage.ada()).toEqual(storage.all.ada);
  await app.closeWorkspace();
});

it('signed out: when it’s someone else’s, who mustn’t be handed edits made since', async () => {
  const { app, toast } = await behindAccess('unlinked', { source: 'account', link: { source: 'access', email: '', method: null, takenBy: null } }, {});
  const storage = fillStorage('unlinked');
  await app.logout(async () => true);
  expect(titles(toast)).not.toContain('You’re still signed in');
  expect(app.session.get().user).toBeNull();
  expect(storage.ada()).toEqual([]);
  expect(location.href).toBe(LOGOUT);
});

it('signed out: also when the account’s session had ended before, and only someone else’s Access sign-in answers', async () => {
  const { app, toast } = await behindAccess('ended', { source: 'account' }, { '/api/me': () => signedInAs({ source: 'access', logout: LOGOUT, behindAccess: true }, 'bea') });
  const storage = fillStorage('ended');
  await app.logout(async () => true);
  expect(titles(toast)).toEqual(['Signing out…']);
  expect(storage.ada()).toEqual([]);
  expect(location.href).toBe(LOGOUT);
});

it.each(['/api/me', LOGOUT])('gives up on a server that accepts the request and never answers: %s', async (stuck) => {
  const { app, toast } = await behindAccess('stalled', { source: 'access' }, {});
  const answers = globalThis.fetch;
  const limits: number[] = [];
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (limits.push(ms), AbortSignal.abort()));
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url !== stuck ? answers(url) : new Promise((_, reject) => init.signal?.aborted ? reject(init.signal.reason) : undefined));
  await app.logout(async () => true);
  expect(titles(toast)).toContain('You’re still signed in');
  expect(Math.max(...limits)).toBeLessThanOrEqual(15_000);
  expect(app.readOnly.get()).toBe(false);
  await app.closeWorkspace();
});

it('puts a time limit on ending the account’s session too', async () => {
  const app = await setup('limit');
  vi.mocked(authClient.signOut).mockClear();
  await app.logout(async () => false);
  expect(authClient.signOut).toHaveBeenCalledWith({ fetchOptions: { timeout: 15_000 } });
});

/** the session as another tab here has saved it since this one loaded */
const otherTab = (user: string, ...workspaces: { id: string; local?: boolean }[]) =>
  localStorage.setItem('sage.session', JSON.stringify({ user: { id: user, name: user, email: '', handle: user }, current: null, workspaces: workspaces.map(w => ({ name: 'Joined there', role: 'member', ...w })) }));
const databases = async () => (await indexedDB.databases()).map(d => d.name);

it('asks about and clears what another tab joined, and keeps what it made on this device', async () => {
  const app = await setup('tabs');
  otherTab('ada', { id: 'tabs' }, { id: 'tabs-joined' }, { id: 'tabs-made', local: true });
  const joined = await openLocalDB('tabs-joined');
  await joined.putUpload({ id: 'file', name: 'notes', workspaceId: 'tabs-joined', url: '', type: 'text/plain', size: 3, blob: new Blob(['abc']), createdAt: 1 });
  joined.close();
  localStorage.setItem('sage.plugin.tabs-joined.plugin:p1', 'token');
  const discard = vi.fn(async () => true);
  await app.logout(discard);
  expect(discard).toHaveBeenCalledWith(expect.objectContaining({ id: 'tabs-joined' }));
  expect(await databases()).not.toContain('sage-tabs-joined');
  expect(localStorage.getItem('sage.plugin.tabs-joined.plugin:p1')).toBeNull();
  expect(app.session.get().workspaces.map(w => w.id)).toEqual(['tabs-local', 'tabs-made']);
});

it('can open a workspace another tab joined, to keep its changes instead of signing out', async () => {
  const app = await setup('offer');
  otherTab('ada', { id: 'offer' }, { id: 'offer-joined' });
  const joined = await openLocalDB('offer-joined');
  await joined.putUpload({ id: 'file', name: 'notes', workspaceId: 'offer-joined', url: '', type: 'text/plain', size: 3, blob: new Blob(['abc']), createdAt: 1 });
  joined.close();
  await app.logout(async w => (await app.openWorkspace(w.id), false));
  expect(location.reload).toHaveBeenCalledOnce();
  expect(new App().session.get()).toMatchObject({ user: { id: 'ada' }, current: 'offer-joined' });
  await expect(app.openWorkspace('unheard-of')).rejects.toThrow('Workspace not available');
  await app.closeWorkspace();
});

it.each([['ada', false], ['bea', true]])('when someone else signs in, clears only what was the last person’s: %s’s copy', async (whose, kept) => {
  const app = await setup('theirs');
  otherTab(whose, { id: 'theirs-joined' });
  (await openLocalDB('theirs-joined')).close();
  vi.stubGlobal('fetch', async () => Response.json({ user: { id: 'bea', name: 'Bea', email: '', handle: 'bea' }, workspaces: [], auth: {} }));
  expect(await app.refreshAccount()).toBe('ok');
  expect((await databases()).includes('sage-theirs-joined')).toBe(kept);
});

it('keeps a workspace that’s only on this device editable while the server answers', async () => {
  const app = await setup('editable');
  await app.openWorkspace('editable-local');
  let during: boolean | undefined;
  vi.mocked(authClient.signOut).mockImplementationOnce((async () => ((during = app.readOnly.get()), { data: null, error: { status: 500 } })) as never);
  await app.logout(async () => true);
  expect(during).toBe(false);
  await app.closeWorkspace();
});

it('stops showing a file as on its way when it arrived during a sign-out that failed', async () => {
  const app = await setup('sending', main);
  const sent: { onload(): void }[] = [];
  vi.stubGlobal('XMLHttpRequest', class {
    upload = {};
    status = 200;
    open() {}
    setRequestHeader() {}
    abort() {}
    onload() {}
    send() { sent.push(this); }
  });
  const pageId = app.ws.createPage({ collectionId: app.ws.createCollection({ name: 'Notes' }).id, title: 'Terns' }).id;
  const [id] = attach([new File(['abc'], 'tern.txt', { type: 'text/plain' })], { kind: 'lines', pageId, parentId: null });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  vi.mocked(authClient.signOut).mockImplementationOnce((async () => {
    sent[0].onload();
    await vi.waitFor(() => expect(uploads.get(id)?.status).toBe('done'));
    expect(app.store.setting('upload:' + id)).toBeTruthy();
    return { data: null, error: { status: 500 } };
  }) as never);
  await app.logout(async () => true);
  expect(app.session.get().user?.id).toBe('ada');
  expect(app.store.setting('upload:' + id)).toBeFalsy();
  await app.closeWorkspace();
});

it('while the server answers: takes no edits that couldn’t sync, keeps the chat draft, and signs out once', async () => {
  const app = await setup('waiting');
  let answer!: (r: unknown) => void;
  vi.mocked(authClient.signOut).mockClear();
  vi.mocked(authClient.signOut).mockImplementationOnce((() => new Promise(r => (answer = r))) as never);
  app.agentDraft.set({ text: 'A long question' });
  const first = app.logout(async () => true);
  const second = app.logout(async () => true);
  await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
  expect(app.ready.get()).toBe(true);
  expect(app.ui.get().toasts.map(t => t.title)).toEqual(['Signing out…']);
  expect(() => app.ws.createCollection({ name: 'Too late' })).toThrow();
  app.applyRole(); // a member list arriving, say
  expect(app.readOnly.get()).toBe(true);
  answer({ data: null, error: { status: 500 } });
  await Promise.all([first, second]);
  expect(authClient.signOut).toHaveBeenCalledOnce();
  expect(app.ui.get().toasts.map(t => t.title)).toEqual(['You’re still signed in']);
  expect(app.agentDraft.get().text).toBe('A long question');
  expect(app.readOnly.get()).toBe(false);
  app.ws.createCollection({ name: 'Fine again' });
  await app.closeWorkspace();
});

it('keeps a workspace made on this device while the server answers', async () => {
  const app = await setup('meanwhile');
  vi.mocked(authClient.signOut).mockImplementationOnce((async () => {
    const s = app.session.get();
    app.session.set({ ...s, workspaces: [...s.workspaces, { id: 'local_new', name: 'New', role: 'owner', local: true }] });
    return { data: { success: true }, error: null };
  }) as never);
  await app.logout(async () => false);
  expect(app.session.get().workspaces.map(w => w.id)).toEqual(['meanwhile-local', 'local_new']);
});

it('goes back to normal when deleting the account never reaches the server', async () => {
  const { app } = await behindAccess('undeleted', { source: 'account' }, { '/api/me': () => { throw new TypeError('Failed to fetch'); } });
  await expect(app.deleteAccount('ada', false)).rejects.toThrow('Couldn’t reach Sage');
  expect((app as unknown as { leaving: boolean }).leaving).toBe(false);
  expect(app.session.get().user?.id).toBe('ada');
  await app.closeWorkspace();
});

it('ends the session before any copy goes, so another tab reloading can’t fetch it again', async () => {
  const app = await setup('order');
  let copies: (string | undefined)[] = [];
  vi.mocked(authClient.signOut).mockImplementationOnce((async () => {
    copies = (await indexedDB.databases()).map(d => d.name);
    return { data: { success: true }, error: null };
  }) as never);
  await app.logout(async () => false);
  expect(copies).toContain('sage-order');
  expect((await indexedDB.databases()).map(d => d.name)).not.toContain('sage-order');
});

it('never assigns a browser-wide key to a cached account without consent', () => {
  localStorage.setItem('sage.session', JSON.stringify({ user: { id: 'ada' }, workspaces: [], current: null }));
  localStorage.setItem(AI_KEY, 'shared');
  new App();
  expect(localStorage.getItem(anthropicKeySlot('ada'))).toBeNull();
  localStorage.setItem(anthropicKeySlot('ada'), 'newer');
  new App();
  expect(localStorage.getItem(anthropicKeySlot('ada'))).toBe('newer');
});
