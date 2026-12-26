// Server-rendered pages for the OAuth flow (sign in + consent).
import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import type { User, WorkspaceInfo } from './directory';
import type { LoginMethod } from './auth';

export const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const shell = (title: string, body: string) => `<!doctype html>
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
</style></head><body><div class="card"><div class="logo">🌿 Sage</div>${body}</div></body></html>`;

/** sign in, then come back to `next` (the consent screen): one button per login method */
export function signInPage(methods: LoginMethod[], next: string, hosted = false) {
  const buttons = methods.length
    ? methods.map((m) => `<button class="primary" data-provider="${esc(m.id)}">Continue with ${esc(m.label)}</button>`).join('')
    : '<p class="err">No sign-in methods are set up on this server yet.</p>';
  return shell(
    'Sign in',
    `<h1>Sign in to connect an agent</h1>
<p>Sign in to Sage, then you’ll come straight back here to choose a workspace and approve the connection.</p>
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
</script>`,
  );
}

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
