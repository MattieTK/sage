import { storageNamespace } from '../shared/identity';
// Standalone Diagnostics & Recovery page served at /diag and /diag.html.
// Intentionally self-contained (zero app bundle imports) so it always loads even if a plugin, stale
// service worker, or corrupted IndexedDB cache prevents the main app from booting.

export function diagPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sage Diagnostics &amp; Recovery</title>
<style>
  :root { color-scheme: light dark; --bg: #fbfbfa; --bg2: #f2f2ef; --fg: #1c1d1f; --fg2: #5c6066; --border: #e2e2de; --accent: #2f7a63; --danger: #c93b3b; }
  @media (prefers-color-scheme: dark) { :root { --bg: #151719; --bg2: #1e2124; --fg: #eceef0; --fg2: #9ba1a6; --border: #2c3035; --accent: #3ea888; --danger: #e55353; } }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--fg); line-height: 1.5; padding: 28px 18px 60px; }
  main { max-width: 720px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  h1 { margin: 0; font-size: 22px; }
  h2 { margin: 0 0 6px; font-size: 16px; }
  p { margin: 0; color: var(--fg2); font-size: 14px; }
  .card { background: var(--bg2); border: 1px solid var(--border); border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  button, a.btn, select, input { font: inherit; font-size: 13.5px; border-radius: 8px; border: 1px solid var(--border); padding: 7px 12px; background: var(--bg); color: var(--fg); text-decoration: none; }
  button, a.btn { cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  button:hover, a.btn:hover { filter: brightness(0.96); }
  button.primary, a.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  button.danger { background: var(--danger); border-color: var(--danger); color: #fff; }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  .log { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; white-space: pre-wrap; margin: 0; }
  .warn { color: var(--danger); font-weight: 500; }
</style>
</head>
<body>
<main>
  <div class="row" style="justify-content:space-between">
    <div>
      <h1>Sage Diagnostics &amp; Recovery</h1>
      <p>Independent recovery tools for this browser and your workspaces.</p>
    </div>
    <a class="btn" href="/">← Back to Sage</a>
  </div>

  <section class="card">
    <h2>Safe Mode &amp; Service Worker</h2>
    <p>Start without plugins or custom CSS, or clear the offline shell cache if the browser keeps loading an old build.</p>
    <div class="row">
      <a class="btn primary" href="/?safe_mode=yes">Reload in Safe Mode</a>
      <button id="btn-sw">Delete Service Worker &amp; Cache</button>
    </div>
    <pre id="sw-status" class="log">Checking service workers…</pre>
  </section>

  <section class="card">
    <h2>Local Device Data (IndexedDB)</h2>
    <p>Inspect cached workspaces on this device. Clearing local data removes any unsynced edits waiting in the outbox.</p>
    <pre id="idb-status" class="log">Scanning IndexedDB…</pre>
    <div class="row">
      <button id="btn-refresh">Refresh</button>
      <button id="btn-wipe" class="danger">Delete Local IndexedDB Data</button>
    </div>
  </section>

  <section class="card">
    <h2>Rewind a Workspace</h2>
    <p>Admins and owners can roll an entire workspace back by a number of minutes (after a bad import, script, or agent session) and undo the last rewind if needed.</p>
    <div id="rewind-auth" class="log">Checking sign-in…</div>
    <div id="rewind-ui" style="display:none;flex-direction:column;gap:10px">
      <div class="row">
        <label>Workspace <select id="rw-ws"></select></label>
        <label>Minutes back <input id="rw-min" type="number" min="1" max="10080" value="15" style="width:90px"></label>
        <button id="btn-preview">Preview</button>
        <button id="btn-rewind" class="danger">Rewind</button>
      </div>
      <pre id="rw-out" class="log" style="display:none"></pre>
      <div id="rw-undo-box" style="display:none;flex-direction:column;gap:8px;padding-top:6px;border-top:1px solid var(--border)">
        <div id="rw-undo-info" style="font-size:13.5px"></div>
        <div class="row">
          <button id="btn-undo-merge" class="primary">Undo Last Rewind (Merge new edits)</button>
          <button id="btn-undo-discard" class="danger">Undo Last Rewind (Discard new edits)</button>
        </div>
      </div>
    </div>
  </section>
</main>
<script>
const $ = (id) => document.getElementById(id);

async function checkSW() {
  if (!('serviceWorker' in navigator)) {
    $('sw-status').textContent = 'Service Worker API not available in this browser.';
    return;
  }
  const regs = await navigator.serviceWorker.getRegistrations();
  const keys = 'caches' in window ? await caches.keys() : [];
  $('sw-status').textContent = 'Origin: ' + location.origin + '\\nService workers: ' + regs.length + '\\nCaches: ' + (keys.join(', ') || '(none)');
}

$('btn-sw').onclick = async () => {
  const regs = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : [];
  for (const r of regs) await r.unregister();
  if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
  await checkSW();
  $('sw-status').textContent += '\\nCleared service workers and caches.';
};

async function scanIDB() {
  if (!indexedDB.databases) {
    $('idb-status').textContent = 'Browser does not support indexedDB.databases() listing.';
    return [];
  }
  const dbs = (await indexedDB.databases()).filter((d) => d.name && d.name.startsWith('${storageNamespace}-'));
  if (!dbs.length) {
    $('idb-status').textContent = 'No local Sage databases found on this device.';
    return [];
  }
  const lines = [];
  for (const info of dbs) {
    try {
      const counts = await new Promise((resolve) => {
        const req = indexedDB.open(info.name);
        req.onerror = () => resolve('error opening');
        req.onsuccess = () => {
          const db = req.result;
          const names = [...db.objectStoreNames];
          if (!names.length) { db.close(); return resolve('empty'); }
          const tx = db.transaction(names, 'readonly');
          const res = {};
          let left = names.length;
          for (const n of names) {
            const c = tx.objectStore(n).count();
            c.onsuccess = () => { res[n] = c.result; if (--left === 0) { db.close(); resolve(res); } };
            c.onerror = () => { if (--left === 0) { db.close(); resolve(res); } };
          }
        };
      });
      lines.push(info.name + ': ' + (typeof counts === 'string' ? counts : Object.entries(counts).map(([k, v]) => k + '=' + v).join(', ')));
    } catch (e) {
      lines.push(info.name + ': ' + e.message);
    }
  }
  $('idb-status').textContent = lines.join('\\n');
  return dbs;
}

$('btn-refresh').onclick = scanIDB;
$('btn-wipe').onclick = async () => {
  if (!confirm('Delete all local Sage IndexedDB data on this device? Any unsynced edits waiting in the outbox will be lost.')) return;
  const dbs = indexedDB.databases ? (await indexedDB.databases()).filter((d) => d.name && d.name.startsWith('${storageNamespace}-')) : [];
  for (const d of dbs) {
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(d.name);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }
  await scanIDB();
  $('idb-status').textContent += '\\nLocal databases deleted. Reload Sage to download a fresh copy.';
};

async function initRewind() {
  try {
    const r = await fetch('/api/me', { headers: { accept: 'application/json', 'X-Sage-Client': '1' } });
    if (!r.ok) {
      $('rewind-auth').textContent = 'Sign in to Sage in this browser first to rewind a workspace.';
      return;
    }
    const me = await r.json();
    const eligible = (me.workspaces || []).filter((w) => w.role === 'owner' || w.role === 'admin');
    if (!eligible.length) {
      $('rewind-auth').textContent = 'Signed in as ' + me.user.name + '. Only workspace admins or owners can rewind.';
      return;
    }
    $('rewind-auth').style.display = 'none';
    $('rewind-ui').style.display = 'flex';
    const sel = $('rw-ws');
    sel.innerHTML = '';
    for (const w of eligible) {
      const o = document.createElement('option');
      o.value = w.id;
      o.textContent = w.name + ' (' + w.role + ')';
      sel.appendChild(o);
    }
    sel.onchange = loadPreview;
    $('btn-preview').onclick = loadPreview;
    $('btn-rewind').onclick = runRewind;
    $('btn-undo-merge').onclick = () => undoRewind('merge');
    $('btn-undo-discard').onclick = () => undoRewind('discard');
    await loadPreview();
  } catch (e) {
    $('rewind-auth').textContent = 'Could not reach server: ' + e.message;
  }
}

async function loadPreview() {
  const wsId = $('rw-ws').value;
  const min = Math.max(1, Number($('rw-min').value || 15));
  const out = $('rw-out');
  out.style.display = 'block';
  out.textContent = 'Loading preview…';
  const r = await fetch('/api/workspaces/' + encodeURIComponent(wsId) + '/rewind?minutes=' + min);
  const d = await r.json();
  if (!r.ok) { out.textContent = d.error || 'Failed to load preview'; return; }
  const p = d.preview;
  out.textContent = 'Target time: ' + new Date(p.targetAt).toLocaleString() + '\\nChanges in window: ' + p.ops + ' ops across ' + p.entities + ' entities (' + p.pages + ' pages, ' + p.blocks + ' lines)';
  if (d.lastRewind) {
    $('rw-undo-box').style.display = 'flex';
    $('rw-undo-info').textContent = '⟲ Last rewound at ' + new Date(d.lastRewind.at).toLocaleString() + ' (rolled back ' + d.lastRewind.minutes + ' min to ' + new Date(d.lastRewind.targetAt).toLocaleString() + ').';
  } else {
    $('rw-undo-box').style.display = 'none';
  }
}

async function runRewind() {
  const wsId = $('rw-ws').value;
  const min = Math.max(1, Number($('rw-min').value || 15));
  if (!confirm('Rewind this workspace by ' + min + ' minutes for everyone? You can undo the last rewind afterwards.')) return;
  const r = await fetch('/api/workspaces/' + encodeURIComponent(wsId) + '/rewind', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ minutes: min }),
  });
  const d = await r.json();
  $('rw-out').style.display = 'block';
  $('rw-out').textContent = r.ok ? 'Rewound ' + d.reverted + ' entities back to ' + new Date(d.rewind.targetAt).toLocaleString() + '.' : (d.error || 'Rewind failed');
  if (r.ok) await loadPreview();
}

async function undoRewind(mode) {
  const wsId = $('rw-ws').value;
  if (!confirm('Undo the last rewind (' + mode + ')?')) return;
  const r = await fetch('/api/workspaces/' + encodeURIComponent(wsId) + '/rewind/undo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  const d = await r.json();
  $('rw-out').style.display = 'block';
  $('rw-out').textContent = r.ok ? 'Undid last rewind (' + d.restored + ' entities restored).' : (d.error || 'Undo failed');
  if (r.ok) await loadPreview();
}

checkSW();
scanIDB();
initRewind();
</script>
</body>
</html>`;
}
