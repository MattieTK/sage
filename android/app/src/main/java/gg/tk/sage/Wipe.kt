package gg.tk.sage

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.webkit.WebViewCompat

/**
 * Delete what one server keeps on this phone: its notes, its offline copy and its sign-in.
 *
 * Android can clear a whole site (`WebStorageCompat.deleteBrowsingDataForSite`), but to it notes.example.com and
 * sage.example.com are one site. Removing one Sage would take the other's unsynced notes with it. So an empty page with
 * this server's address clears what belongs to that address, and needs no network to do it.
 *
 * The site's service worker stays registered, as such a page has no say over it. It's the site's own public script,
 * without its copies of anything.
 */
@SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
fun wipe(context: Context, server: Server, done: () -> Unit) {
    val cookies = CookieManager.getInstance()
    for (pair in cookies.getCookie(server.origin).orEmpty().split(';')) {
        val name = pair.substringBefore('=').trim()
        if (name.isEmpty()) continue
        // sign-ins are set for this host alone, but a cookie can also belong to the names above it
        val secure = if (server.origin.startsWith("https:")) "; Secure" else ""
        cookies.setCookie(server.origin, "$name=; Path=/; Max-Age=0$secure")
    }
    cookies.flush()

    // (a view that's on no screen never runs what's posted to it)
    val ui = Handler(Looper.getMainLooper())
    val page = WebView(context)
    var finished = false
    val finish = {
        if (!finished) {
            finished = true
            WebStorage.getInstance().deleteOrigin(server.origin)
            page.destroy()
            done()
        }
    }
    page.settings.javaScriptEnabled = true
    page.settings.domStorageEnabled = true
    WebViewCompat.addWebMessageListener(page, "wiped", setOf(server.origin)) { _, _, _, _, _ -> ui.post(finish) }
    page.loadDataWithBaseURL(server.origin + "/", "<!doctype html><script>$WIPE</script>", "text/html", "utf-8", null)
    // a database another page holds open keeps its deletion waiting. Android's own clearing in `finish` still runs.
    ui.postDelayed(finish, 8_000)
}

private const val WIPE = """
(async () => {
  const all = (list, each) => Promise.allSettled(list.map(each));
  const gone = (name) => new Promise((done) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = done; });
  const tries = [
    () => { localStorage.clear(); sessionStorage.clear(); },
    async () => all(await caches.keys(), (k) => caches.delete(k)),
    async () => all(await indexedDB.databases(), (d) => gone(d.name)),
    async () => { const root = await navigator.storage.getDirectory(); for await (const name of root.keys()) await root.removeEntry(name, { recursive: true }); },
  ];
  for (const attempt of tries) try { await attempt(); } catch {}
  wiped.postMessage('');
})();
"""
