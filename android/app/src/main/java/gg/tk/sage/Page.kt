package gg.tk.sage

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.View
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import kotlin.math.roundToInt

/** what the page asks of the app around it */
interface PageHost {
    fun signIn(method: String?)
    fun chooseServer()
    fun leave()
    /** the page's colours, what's dimming it, and the colour of a sheet that stands on the bottom edge */
    fun look(look: Look, veil: Int?, sheet: Int?)
    fun chooseFile(params: WebChromeClient.FileChooserParams, done: ValueCallback<Array<Uri>>): Boolean
    /** full screen, for a presentation, or null when it ends */
    fun fill(view: View?)
    /** the page is on screen */
    fun arrived()
    fun failed(problem: Problem, status: Int = 0)
    /** the web view's process is gone, and this page with it */
    fun crashed()
}

enum class Problem {
    OFFLINE,
    /** the server answered with an error */
    BROKEN,
    /** a page came, and nothing in it ran */
    SILENT,
    SIGNED_OUT,
}

/** whether this phone's web view can do what Sage needs. Android keeps it up to date, but not on every phone. */
fun webViewReady(context: Context) = WebViewCompat.getCurrentWebViewPackage(context) != null &&
    WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
    WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)

/**
 * One server's Sage, in a web view. It's the server's own site, so it always matches that server's version and works
 * offline the way it does in a browser. Nothing else opens in here: other sites go to the phone's browser.
 */
@SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
class Page(private val context: Context, val server: Server, private val host: PageHost, private val files: Files) {
    private var reply: JavaScriptReplyProxy? = null
    /** a workspace is open, so there's somewhere for shared text to go */
    private var ready = false
    private val waiting = mutableListOf<JSONObject>()
    private var failed = false
    private val ui = Handler(Looper.getMainLooper())
    /** a page that hasn't said a word by now never will: its scripts didn't load */
    private val silence = Runnable { if (reply == null) fail(Problem.SILENT) }

    val view: WebView = WebView(context).apply {
        setBackgroundColor(server.look?.bottom ?: Color.TRANSPARENT)
        isVerticalScrollBarEnabled = false
        overScrollMode = View.OVER_SCROLL_NEVER
        // the app keeps the page clear of the bars and the keyboard, so the page mustn't make room for them again
        ViewCompat.setOnApplyWindowInsetsListener(this) { _, _ -> WindowInsetsCompat.CONSUMED }
        settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            userAgentString = "$userAgentString $USER_AGENT"
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        webViewClient = Client()
        webChromeClient = Chrome()
        // only this server's own pages get the channel, and of those only the one in front (never a frame in it)
        WebViewCompat.addWebMessageListener(this, "sageApp", setOf(server.origin)) { _, message, _, mainFrame, proxy ->
            if (mainFrame) hear(message, proxy)
        }
    }

    /** text as large as the phone's own setting has it, which can change while the page is open */
    fun textSize() {
        view.settings.textZoom = (context.resources.configuration.fontScale * 100).roundToInt()
    }

    init {
        textSize()
    }

    fun open(path: String = "/") {
        failed = false
        view.loadUrl(server.origin + path)
    }

    fun reload() = if (view.url == null) open() else {
        failed = false
        view.reload()
    }

    /** Back: the page closes what's open or steps back, and answers `leave` when there's nowhere to go */
    fun back() = if (ready) tell(JSONObject().put("type", "back")) else host.leave()

    fun keyboard(open: Boolean) = tell(JSONObject().put("type", "keyboard").put("open", open))

    fun signInEnded(message: String?) = tell(JSONObject().put("type", "sign-in").apply { if (message != null) put("message", message) })

    fun capture(title: String?, text: String) = whenReady(JSONObject().put("type", "capture").put("text", text).apply { if (title != null) put("title", title) })

    fun show(path: String) = whenReady(JSONObject().put("type", "open").put("path", path))

    fun close() {
        ui.removeCallbacks(silence)
        view.stopLoading()
        view.destroy()
    }

    private fun tell(message: JSONObject) {
        reply?.postMessage(message.toString())
    }

    private fun whenReady(message: JSONObject) {
        if (ready) tell(message) else waiting += message
    }

    private fun hear(message: WebMessageCompat, proxy: JavaScriptReplyProxy) {
        reply = proxy
        if (message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) return files.write(message.arrayBuffer)
        val said = JSONObject(message.data ?: return)
        when (said.optString("type")) {
            "ready" -> {
                ready = true
                waiting.forEach(::tell)
                waiting.clear()
            }
            "theme" -> {
                fun optional(name: String) = said.optString(name).ifEmpty { null }?.let(::colour)
                host.look(Look(colour(said.optString("top")), colour(said.optString("bottom")), said.optBoolean("dark")), optional("veil"), optional("sheet"))
            }
            "sign-in" -> host.signIn(said.optString("method").ifEmpty { null })
            "servers" -> host.chooseServer()
            "leave" -> host.leave()
            "file" -> files.begin(said)
            "file-end" -> files.end(said.optInt("id"))
        }
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            request.isForMainFrame && !staysHere(request.url)

        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            ready = false
            reply = null
            ui.removeCallbacks(silence)
            ui.postDelayed(silence, 20_000)
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            if (!failed) host.arrived()
        }

        override fun onPageFinished(view: WebView, url: String) {
            // everything it asked for came or failed by now, so a page that's still quiet isn't slow: its scripts are missing
            if (reply != null || failed) return
            ui.removeCallbacks(silence)
            ui.postDelayed(silence, 3_000)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) fail()
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame && response.statusCode >= 400) fail(Problem.BROKEN, response.statusCode)
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (error.url?.toUri()?.let { origin(it) } == server.origin && !ready) fail()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            host.crashed()
            return true
        }
    }

    private fun fail(problem: Problem = Problem.OFFLINE, status: Int = 0) {
        failed = true
        ui.removeCallbacks(silence)
        host.failed(problem, status)
    }

    /** Whether the web view itself goes to an address. If not, this has sent the person wherever they should be. */
    private fun staysHere(url: Uri): Boolean {
        val path = url.path.orEmpty()
        val here = origin(url) == server.origin
        when {
            // Access has no sign-in for this page any more. What's on screen stays, and signing in is the browser's job.
            url.host.orEmpty().endsWith(".cloudflareaccess.com") || here && path == "/cdn-cgi/access/login" ->
                if (ready) host.signIn(null) else fail(Problem.SIGNED_OUT)
            // the site's documents, and giving the command line access: pages for the browser, signed in there
            !here || READING.containsMatchIn(path) -> browse(context, url)
            else -> return true
        }
        return false
    }

    private inner class Chrome : WebChromeClient() {
        override fun onCreateWindow(view: WebView, dialog: Boolean, userGesture: Boolean, result: Message): Boolean {
            if (!userGesture) return false
            // A new window only says where it's going once it tries to go there. This one exists to hear that.
            val scout = WebView(context)
            scout.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(window: WebView, request: WebResourceRequest): Boolean {
                    if (staysHere(request.url)) browse(context, request.url)
                    // not `scout.post`: a view that's on no screen never runs what's posted to it
                    ui.post { scout.destroy() }
                    return true
                }

                // it has nothing to lose, and mustn't take the app with it
                override fun onRenderProcessGone(window: WebView, detail: RenderProcessGoneDetail) = true
            }
            (result.obj as WebView.WebViewTransport).webView = scout
            result.sendToTarget()
            return true
        }

        override fun onShowFileChooser(view: WebView, done: ValueCallback<Array<Uri>>, params: FileChooserParams) = host.chooseFile(params, done)

        override fun onShowCustomView(view: View, callback: CustomViewCallback) = host.fill(view)

        override fun onHideCustomView() = host.fill(null)
    }

    companion object {
        private val READING = Regex("^/(privacy|terms|features|use-cases|compare|guides|cli|diag|licenses\\.txt)([/.]|$)")
    }
}

fun origin(url: Uri): String {
    val port = url.port.takeIf { it > 0 && !(url.scheme == "https" && it == 443) && !(url.scheme == "http" && it == 80) }
    return "${url.scheme}://${url.host?.lowercase()}${port?.let { ":$it" }.orEmpty()}"
}

/** Open an address outside Sage: web pages in the browser, in front of the app, and mail and phone links in their apps. */
fun browse(context: Context, url: Uri) {
    try {
        when (url.scheme) {
            "https", "http" -> CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, url)
            "mailto", "tel", "sms", "geo" -> context.startActivity(Intent(Intent.ACTION_VIEW, url))
            // `intent:` and other apps' own schemes would let a note start anything on the phone
        }
    } catch (_: ActivityNotFoundException) {
        // no browser, or nothing that makes calls: there's nowhere to send the person
    }
}

/** a colour as the page gives it: `#fffef8`, or `rgb(255, 254, 248)` or `rgba(0, 0, 0, 0.45)` as the browser works it out */
fun colour(css: String): Int {
    val parts = Regex("[\\d.]+").findAll(css.takeIf { it.trim().startsWith("rgb") }.orEmpty()).map { it.value.toFloat() }.toList()
    if (parts.size >= 3) return Color.argb(((parts.getOrNull(3) ?: 1f) * 255).roundToInt(), parts[0].toInt(), parts[1].toInt(), parts[2].toInt())
    return runCatching { Color.parseColor(css.trim()) }.getOrDefault(Color.WHITE)
}
