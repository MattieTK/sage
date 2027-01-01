// Server-rendered pages for the OAuth flow (sign in + consent).
import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import type { User, WorkspaceInfo } from './directory';
import type { LoginMethod } from './auth';
import { mark } from '../src/home/site/chrome';
import newsreader from '@fontsource-variable/newsreader/files/newsreader-latin-standard-normal.woff2?url';
import newsreaderItalic from '@fontsource-variable/newsreader/files/newsreader-latin-standard-italic.woff2?url';
import grotesk from '@fontsource/space-grotesk/files/space-grotesk-latin-400-normal.woff2?url';
import groteskMedium from '@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff2?url';

export const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The app's own look (android/, src/app/app.css), for the browser's part in signing in to it. */
const APP_LOOK = `
  @font-face { font-family:Newsreader; font-weight:200 800; src:url("${newsreader}") format("woff2"); }
  @font-face { font-family:Newsreader; font-style:italic; font-weight:200 800; src:url("${newsreaderItalic}") format("woff2"); }
  @font-face { font-family:"Space Grotesk"; font-weight:400; src:url("${grotesk}") format("woff2"); }
  @font-face { font-family:"Space Grotesk"; font-weight:500; src:url("${groteskMedium}") format("woff2"); }
  :root { --bg:#fbf5e6; --card:#fffef8; --fg:#182f25; --mut:#435348; --line:#dedfd3; --acc:#28573e; --em:#387253; --on:#fff; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0a242d; --card:#14323a; --fg:#faf6e9; --mut:#cbd5c9; --line:#27464d; --acc:#faf6e9; --em:#fbdfa6; --on:#182f25; } }
  body { place-items:stretch; font-size:17px; }
  .card { display:flex; flex-direction:column; width:min(480px, 100%); min-height:100vh; min-height:100dvh; margin:auto; padding:28px 26px 24px; border:0; border-radius:0; background:none; box-shadow:none; }
  .logo, h1 { font-family:Newsreader, Georgia, serif; font-weight:500; letter-spacing:-.035em; }
  .logo { font-size:27px; margin-bottom:34px; color:var(--fg); gap:7px; }
  .logo svg { height:31px; color:var(--acc); }
  h1 { font-size:42px; line-height:1.02; margin:0 0 14px; text-wrap:balance; }
  h1 em { color:var(--em); }
  p { margin:0 0 14px; text-wrap:pretty; }
  p strong { color:var(--fg); font-weight:500; overflow-wrap:anywhere; }
  .push { margin-top:auto; padding-top:32px; }
  .row { margin-top:14px; }
  button { min-height:54px; padding:10px 20px; border-radius:30px; font-size:17px; font-weight:500; }
  button.primary { color:var(--on); }
  button:disabled { opacity:.6; }
  .warn { padding:12px 16px; border:1px solid var(--line); border-radius:14px; background:var(--card); color:var(--mut); font-size:15px; }
  label { font-size:15px; }
  input { padding:13px 16px; border-radius:14px; border-color:color-mix(in srgb, var(--mut) 70%, var(--bg)); background:var(--card); }
  .err { color:#862800; }
  a { color:var(--em); text-underline-offset:3px; }
  .other { margin:18px 0 0; text-align:center; font-size:15px; }
  @media (prefers-color-scheme: dark) { .err { color:#ffd2bd; } }
`;

const shell = (title: string, body: string, look = '') => `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; --bg:#f7f6f3; --card:#fff; --fg:#1f1e1c; --mut:#77746e; --line:#e6e3dc; --acc:#2f6f5e; }
  @media (prefers-color-scheme: dark) { :root { --bg:#161615; --card:#1f1f1d; --fg:#ecebe8; --mut:#9b988f; --line:#2f2e2b; --acc:#6cc4a6; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--fg); font: 15px/1.5 "Space Grotesk", ui-sans-serif, system-ui, -apple-system, sans-serif; }
  .card { width:min(440px, 92vw); background:var(--card); border:1px solid var(--line); border-radius:14px; padding:28px; box-shadow: 0 10px 30px rgba(0,0,0,.06); }
  h1 { font-size:22px; margin:0 0 6px; letter-spacing:-.01em; }
  p { color:var(--mut); margin:6px 0 14px; }
  label { display:block; font-size:13px; color:var(--mut); margin:12px 0 4px; }
  input, select { width:100%; padding:10px 12px; border-radius:8px; border:1px solid var(--line); background:transparent; color:var(--fg); font:inherit; }
  .row { display:flex; gap:10px; margin-top:20px; }
  button { flex:1; padding:10px 14px; border-radius:8px; border:1px solid var(--line); background:transparent; color:var(--fg); font:inherit; cursor:pointer; }
  button.primary { background:var(--acc); color:#fff; border-color:var(--acc); }
  .warn { background: #fdf0e1; color:#7a4b12; padding:8px 10px; border-radius:8px; font-size:13px; }
  .err { color:#c0392b; }
  .logo { font-weight:700; letter-spacing:-.02em; display:flex; gap:8px; align-items:center; margin-bottom:18px; color:var(--acc); }
  .radio { display:flex; gap:8px; }
  .radio label { flex:1; margin:0; border:1px solid var(--line); border-radius:8px; padding:10px; color:var(--fg); cursor:pointer; }
  .radio input { width:auto; margin-right:6px; }
${look}</style></head><body><div class="card"><div class="logo">${look ? mark : '🌿'} Sage</div>${body}</div></body></html>`;

/** sign in, then come back to `next` (the consent screen): one button per login method */
export function signInPage(methods: LoginMethod[], next: string, hosted = false, app?: { provider: string | null }) {
  const buttons = methods.length
    ? methods.map((m) => `<button class="primary" data-provider="${esc(m.id)}">Continue with ${esc(m.label)}</button>`).join('')
    : '<p class="err">No sign-in methods are set up on this server yet.</p>';
  return shell(
    'Sign in',
    `${app ? `<h1>Sign in to <em>Sage</em></h1>
<p>Sign in here in your browser, and you’ll go straight back to the app.</p>
<div class="push"></div>` : `<h1>Sign in to connect an agent</h1>
<p>Sign in to Sage, then you’ll come straight back here to choose a workspace and approve the connection.</p>`}
<div class="row" style="flex-direction:column">${buttons}</div>
${hosted ? '<p>By signing in you agree to the <a href="/terms" target="_blank" rel="noopener">Terms of Service</a>. Read the <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</p>' : ''}
<p class="err" id="err" hidden></p>
<script>
document.querySelectorAll('[data-provider]').forEach((b) => b.addEventListener('click', async () => {
  b.disabled = true;
  try {
    const r = await fetch('/api/auth/sign-in/social', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: b.dataset.provider, callbackURL: ${JSON.stringify(next).replace(/</g, '\\u003c')} }) });
    const d = await r.json();
    if (!d.url) throw new Error(d.message || 'Sign-in failed');
    location.href = d.url;
  } catch (e) {
    const el = document.getElementById('err'); el.textContent = e.message; el.hidden = false; b.disabled = false;
  }
}));
${app?.provider && methods.some((m) => m.id === app.provider) ? `document.querySelector('[data-provider="${app.provider}"]').click();` : ''}
</script>`,
    app ? APP_LOOK : '',
  );
}

/** hand this browser's sign-in to the Android app (worker/app-sign-in.ts). The press is what lets the browser open it. */
export function appPage(challenge: string, user: User, other: 'account' | 'access') {
  return shell(
    'Open the Sage app',
    `<h1>Continue <em>in the app?</em></h1>
<p>The Sage app on this phone will be signed in as <strong>${esc(user.email)}</strong>.</p>
<p class="warn">Continue only if you just chose to sign in from the Sage app.</p>
<form method="post" action="/authorize/app" class="push">
<input type="hidden" name="challenge" value="${esc(challenge)}">
<input type="hidden" name="user" value="${esc(user.id)}">
<div class="row"><button class="primary">Continue</button></div>
</form>
<p class="other">${other === 'access' ? '<a href="/cdn-cgi/access/logout">Use a different account</a>' : '<a href="#" id="switch">Use a different account</a>'}</p>
${other === 'access' ? '' : `<script>
document.getElementById('switch').addEventListener('click', async (e) => {
  e.preventDefault();
  await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  location.reload();
});
</script>`}`,
    APP_LOOK,
  );
}

/** sign in to the app as an app store reviewer (worker/auth.ts) */
export function reviewPage(challenge: string, wrong = false) {
  return shell(
    'Reviewer sign-in',
    `<h1>Sign in as <em>a reviewer</em></h1>
<p>For app store reviewers. Use the username and password from the review notes.</p>
<form method="post" action="/authorize/app/review">
<input type="hidden" name="challenge" value="${esc(challenge)}">
<label for="username">Username</label>
<input id="username" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required>
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required>
${wrong ? '<p class="err" role="alert" style="margin:14px 0 0">That username or password isn’t right.</p>' : ''}
<div class="row"><button class="primary">Sign in</button></div>
</form>`,
    APP_LOOK,
  );
}

/** something went wrong on the way to the app */
export const appProblemPage = (message: string) => shell('Open the Sage app', `<h1>That <em>didn’t work</em></h1><p>${esc(message)}</p>`, APP_LOOK);

export function authorizePage(d: ConsentDescription, handle: string, user: User, workspaces: WorkspaceInfo[]) {
  const name = esc(d.clientName);
  const origin = d.clientDomain ? `Published by <strong>${esc(d.clientDomain)}</strong>.` : 'This app registered itself; its name is not verified.';
  return shell(
    `Connect ${d.clientName}`,
    `<h1>Connect ${name} to Sage?</h1>
<p>${origin} Access will be sent to <strong>${esc(d.redirectHost)}</strong>. Signed in as ${esc(user.email)}.</p>
${d.redirectIsLoopback ? '<p class="warn">This sends access to an app on your computer. Continue only if you just started connecting from it.</p>' : ''}
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${esc(handle)}">
<input type="hidden" name="client" value="${name}">
<label>Workspace</label>
<select name="workspace">${workspaces.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select>
<label>Access</label>
<div class="radio">
  <label><input type="radio" name="access" value="read" checked>Read only</label>
  <label><input type="radio" name="access" value="write">Read &amp; write</label>
</div>
<p style="font-size:13px">Edits by ${name} are attributed to it, show up live in the app, and can be reverted from Settings → Agents.</p>
<div class="row"><button name="decision" value="deny">Deny</button><button class="primary" name="decision" value="approve">Allow</button></div>
</form>`,
  );
}
