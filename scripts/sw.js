// Offline app shell: cache-first for hashed assets, network-first for navigations.
const namespace = typeof __SAGE_NAMESPACE__ === 'string' ? __SAGE_NAMESPACE__ : 'sage';
const CACHE = namespace + '-shell-v1';
// The Android app's page opens this cache (src/app/native.ts). A worker isn't told it's in the app: Android gives it the plain web view's name.
const IN_APP = namespace + '-app';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  // Other caches can contain downloaded files belonging to another installation.
  e.waitUntil(self.clients.claim().then(() => upgradeFiles()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Standalone documents must never replace the offline app shell at '/'.
  if (e.request.destination === 'iframe' || url.pathname === '/licenses.txt' || /^\/(demo|privacy|terms|features|use-cases|compare|guides)(\.html|\/[a-z-]+(\.html)?)?\/?$|^\/(sitemap\.xml|robots\.txt|llms\.txt)$/.test(url.pathname)) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/mcp') || url.pathname.startsWith('/authorize') || url.pathname.startsWith('/oauth') || url.pathname.startsWith('/.well-known') || url.pathname === '/diag' || url.pathname === '/diag.html') return;
  const file = /^\/files\/([\w-]+)\//.exec(url.pathname);
  if (file) {
    e.respondWith(attachment(e.request, file[1]));
    return;
  }
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then(async (r) => {
          // Only Sage's own page can open it offline
          if (r.ok) {
            const copy = r.clone();
            caches.open(CACHE).then((c) => c.put('/', copy));
            return r;
          }
          // A redirect is Cloudflare Access asking for a sign-in that ran out, and 5xx is a server in trouble. A browser
          // shows both. The Android app opens its copy: the notes are there, and it offers to sign in when that's wanted.
          if ((r.type === 'opaqueredirect' || r.status >= 500) && await caches.has(IN_APP)) return (await caches.match('/', { cacheName: CACHE })) ?? r;
          return r;
        })
        .catch(() => caches.match('/', { cacheName: CACHE })),
    );
    return;
  }
  e.respondWith(
    // The app saves these files itself (src/app/keep.ts), by plain name and without an Origin. The page asks for a script
    // with an Origin, which a server answering `Vary: Origin` tells apart, and for the icon font with a version after '?'.
    // A file in /assets/ is named for its content, so neither makes it another file.
    caches.match(e.request, { cacheName: CACHE, ignoreVary: true, ignoreSearch: url.pathname.startsWith('/assets/') }).then(
      (hit) =>
        hit ||
        fetch(e.request).then((r) => {
          if (r.ok && url.pathname.startsWith('/assets/')) {
            const copy = r.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return r;
        }),
    ),
  );
});

// Downloaded attachments use the replica's key. A signed-out or previously deleted
// replica must never be recreated just to serve an old cached response.
function deviceKey(id) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(namespace + '-' + id);
    req.onupgradeneeded = () => req.transaction.abort();
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('keys')) { db.close(); resolve(null); return; }
      const read = db.transaction('keys').objectStore('keys').get('device');
      read.onerror = () => reject(read.error);
      read.onsuccess = () => resolve(read.result);
      db.close();
    };
  });
}

// Early downloads predate fileHeaders. Treat their MIME type as untrusted even on
// the first offline read. Only inert raster images may open inline without the server.
function legacyResponse(hit) {
  if (hit.headers.has('content-disposition') && hit.headers.has('content-security-policy') &&
      hit.headers.get('x-content-type-options') === 'nosniff') return hit;
  const type = (hit.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const image = /^image\/(png|jpeg|webp|avif|gif|bmp)$/.test(type);
  return new Response(hit.body, { headers: {
    'cache-control': 'private, no-store',
    'content-type': image ? type : 'application/octet-stream',
    'content-disposition': image ? 'inline' : 'attachment',
    'content-security-policy': "default-src 'none'; sandbox",
    'x-content-type-options': 'nosniff',
  } });
}

async function attachment(request, id, migrateOnly = false) {
  // Enforce the same origin boundary on offline reads, before looking up any local bytes.
  if (!migrateOnly) {
    const origin = new URL(request.url).origin;
    const site = request.headers.get('Sec-Fetch-Site');
    const ref = request.referrer || request.headers.get('Referer');
    if ((site && site !== 'same-origin' && site !== 'none') ||
        (request.headers.has('Origin') && request.headers.get('Origin') !== origin) ||
        (ref && ref !== 'about:client' && !ref.startsWith(origin + '/'))) {
      return new Response('Forbidden', { status: 403 });
    }
  }
  const key = await deviceKey(id).catch(() => null);
  if (!key) {
    if (migrateOnly) return;
    if (request.headers.has(`x-${namespace}-download`)) return new Response('Offline storage unavailable', { status: 507 });
    return fetch(request);
  }
  const cache = await caches.open(CACHE);
  const additionalData = new TextEncoder().encode('file:' + request.url);
  const digest = await crypto.subtle.digest('SHA-256', additionalData);
  const address = '/_local-file/' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  const legacy = await cache.match(request);
  if (!legacy && migrateOnly) return;
  const hit = !legacy && await cache.match(address);
  if (hit) {
    try {
      const bytes = new Uint8Array(await hit.arrayBuffer());
      const body = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData }, key, bytes.subarray(12));
      const end = 4 + new DataView(body).getUint32(0);
      const headers = new Headers(JSON.parse(new TextDecoder().decode(body.slice(4, end))));
      headers.set('cross-origin-resource-policy', 'same-origin');
      return new Response(body.slice(end), { headers });
    } catch {
      // A different account may now be using this browser. Recheck access online.
      await cache.delete(address);
    }
  }
  if (migrateOnly && (legacy.status !== 200 || legacy.redirected)) return;
  let response;
  if (legacy?.status === 200 && !legacy.redirected) {
    const old = legacyResponse(legacy);
    const headers = new Headers(old.headers);
    headers.set('cross-origin-resource-policy', 'same-origin');
    response = new Response(old.body, { headers });
  } else response = await fetch(request);
  if (response.status !== 200 || !response.headers.has('content-disposition') || response.redirected) return response;
  try {
    const headers = new Headers({ 'cache-control': 'private, no-store' });
    for (const h of ['content-type','content-disposition','content-security-policy','x-content-type-options'])
      if (response.headers.has(h)) headers.set(h, response.headers.get(h));
    const metadata = new TextEncoder().encode(JSON.stringify([...headers]));
    const len = new DataView(new ArrayBuffer(4));
    len.setUint32(0, metadata.length);
    const data = await new Blob([len, metadata, await response.clone().arrayBuffer()]).arrayBuffer();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, data);
    await cache.put(address, new Response(new Blob([iv, ciphertext])));
    if (legacy) {
      // Verify the encrypted copy actually landed before removing the old download.
      const saved = await cache.match(address);
      if (!saved) throw new Error('Missing encrypted download');
      const bytes = new Uint8Array(await saved.arrayBuffer());
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData }, key, bytes.subarray(12));
      await cache.delete(request);
    }
  } catch {
    if (request.headers.has(`x-${namespace}-download`)) return new Response('Offline storage unavailable', { status: 507 });
  }
  return response;
}

async function upgradeFiles(workspace) {
  const cache = await caches.open(CACHE);
  for (const request of await cache.keys()) {
    const id = /^\/files\/([\w-]+)\//.exec(new URL(request.url).pathname)?.[1];
    if (id && (!workspace || id === workspace)) await attachment(request, id, true);
  }
}

self.addEventListener('message', e => {
  if (e.data?.type === 'encrypt-files' && typeof e.data.id === 'string') e.waitUntil(upgradeFiles(e.data.id));
});
