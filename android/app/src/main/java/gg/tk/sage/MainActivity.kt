package gg.tk.sage

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.browser.auth.AuthTabColorSchemeParams
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.ComposeView
import androidx.core.content.FileProvider
import androidx.core.graphics.ColorUtils
import androidx.core.net.toUri
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type.displayCutout
import androidx.core.view.WindowInsetsCompat.Type.ime
import androidx.core.view.WindowInsetsCompat.Type.systemBars
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewCompat
import java.io.File
import java.util.concurrent.Executors

/** The one activity: the page of the server in use, with the app's own screens (Screens.kt) in front of it when it has something to say. */
class MainActivity : ComponentActivity(), PageHost {
    private val servers by lazy { Servers(this) }
    private val signIn by lazy { SignIn(this) }
    private val files by lazy { Files(applicationContext) }
    private val network = Executors.newSingleThreadExecutor()
    private val ui = Handler(Looper.getMainLooper())

    private lateinit var root: FrameLayout
    /** holds the page clear of the bars and the keyboard, and colours what's behind them */
    private lateinit var frame: FrameLayout
    private lateinit var screens: ComposeView
    private val edges = Edges()
    private var page: Page? = null
    private var full: View? = null
    private var crashed = 0L

    private var screen by mutableStateOf<Screen?>(null)
    private var list by mutableStateOf<List<Server>>(emptyList())
    private var current by mutableStateOf<Server?>(null)
    private var busy by mutableStateOf(false)
    private var removing by mutableStateOf<Server?>(null)
    private var error by mutableStateOf<String?>(null)

    /** there's something to look at, so the splash can go */
    private var settled = false

    private val authTab = AuthTabIntent.registerActivityResultLauncher(this) { result ->
        val uri = result.resultUri
        if (uri != null) finishSignIn(uri)
        // a browser without auth tabs closes its own tab when it brings the code (onNewIntent), which looks like giving up
        else ui.postDelayed({ if (!busy) page?.signInEnded(null) }, 500)
    }

    private var choosing: ValueCallback<Array<Uri>>? = null
    private var photo: File? = null
    private val chooser = registerForActivityResult(StartActivityForResult()) { result ->
        val data = result.data
        val clip = data?.clipData
        val picked = when {
            result.resultCode != Activity.RESULT_OK -> null
            clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
            data?.data != null -> arrayOf(data.data!!)
            photo.let { it != null && it.length() > 0 } -> arrayOf(shared(photo!!))
            else -> null
        }
        // a page gets what someone chose, and never a file of the app's own by another app's say-so
        choosing?.onReceiveValue(picked?.filter { it.scheme == "content" }?.toTypedArray())
        choosing = null
        photo = null
    }

    override fun onCreate(saved: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(saved)
        WindowCompat.enableEdgeToEdge(window)
        window.isNavigationBarContrastEnforced = false
        splash.setKeepOnScreenCondition { !settled }
        ui.postDelayed({ settled = true }, 4_000)

        root = FrameLayout(this)
        frame = FrameLayout(this).apply { background = edges }
        screens = ComposeView(this).apply {
            setContent { screen?.let { Screens(it, list, current, busy, removing, error, actions) } }
        }
        root.addView(frame, MATCH_PARENT, MATCH_PARENT)
        root.addView(screens, MATCH_PARENT, MATCH_PARENT)
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(systemBars() or displayCutout())
            val keyboard = insets.getInsets(ime()).bottom
            frame.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard))
            page?.keyboard(insets.isVisible(ime()))
            insets
        }
        onBackPressedDispatcher.addCallback(this, back)
        bars()

        list = servers.all
        val server = servers.current
        when {
            !webViewReady(this) -> show(oldWebView())
            server == null -> show(if (list.isEmpty()) Screen.Welcome else Screen.Servers)
            else -> open(server, saved?.getString("path") ?: "/")
        }
        if (saved == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) take(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        take(intent)
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        val url = page?.view?.url?.toUri() ?: return
        if (origin(url) == page?.server?.origin) out.putString("path", url.toString().removePrefix(page!!.server.origin))
    }

    override fun onConfigurationChanged(config: Configuration) {
        // the web view asks the theme whether it's dark, so the theme has to be read again first
        theme.applyStyle(R.style.Theme_Sage, true)
        super.onConfigurationChanged(config)
        page?.textSize()
        bars()
    }

    override fun onDestroy() {
        choosing?.onReceiveValue(null)
        page?.close()
        network.shutdown()
        super.onDestroy()
    }

    // ---- what Android brings ----

    private fun take(intent: Intent) {
        when (intent.action) {
            Intent.ACTION_VIEW -> intent.data?.takeIf { it.scheme == REDIRECT_SCHEME }?.let(::finishSignIn)
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)?.let { capture(intent.getStringExtra(Intent.EXTRA_SUBJECT), it) }
            Intent.ACTION_PROCESS_TEXT -> intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.let { capture(null, it.toString()) }
            "gg.tk.sage.OPEN" -> intent.data?.schemeSpecificPart?.takeIf { it in setOf("/capture", "/tasks", "/search") }?.let { path ->
                later = { it.show(path) }
                deliver()
            }
        }
    }

    /** what to do with a page, once a server has been chosen */
    private var later: ((Page) -> Unit)? = null

    private fun capture(title: String?, text: String) {
        later = { it.capture(title, text) }
        deliver()
    }

    private fun deliver() {
        val page = page ?: return
        if (screen == Screen.Servers || screen == Screen.Address) show(null)
        later?.invoke(page)
        later = null
    }

    private val back = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            when (val now = screen) {
                null -> if (full != null) page?.view?.evaluateJavascript("document.exitFullscreen()", null) else page?.back()
                Screen.Address, Screen.Servers -> if (now == Screen.Servers && page == null) leave() else actions.back()
                else -> leave()
            }
        }
    }

    // ---- servers ----

    private val actions = Actions(
        hosted = { connect(HOSTED) },
        ownServer = { show(Screen.Address) },
        connect = { typed ->
            val origin = originOf(typed)
            if (origin == null) error = "That isn’t a web address. It looks like notes.example.com." else connect(origin)
        },
        open = { server -> if (server.origin == page?.server?.origin && notice == null) show(null) else open(server) },
        remove = ::remove,
        servers = { show(Screen.Servers) },
        back = {
            show(when {
                busy -> screen
                screen == Screen.Address && list.isEmpty() -> Screen.Welcome
                screen == Screen.Address -> Screen.Servers
                else -> notice
            })
        },
    )

    private fun connect(origin: String) = work({ findServer(origin) }) { server ->
        val known = list.find { it.origin == server.origin }
        keep(known?.copy(access = server.access) ?: server)
        // Cloudflare Access is in front of every page, so there's nothing to show before it's been through
        if (server.access && known == null) {
            create(server)
            failed(Problem.SIGNED_OUT)
            signIn(null)
        } else open(server)
    }

    private fun open(server: Server, path: String = "/") {
        create(server)
        page?.open(path)
        show(null)
    }

    private fun create(server: Server) {
        page?.let {
            frame.removeView(it.view)
            it.close()
        }
        notice = null
        servers.current = server
        current = servers.current
        server.look?.let(::dress)
        page = Page(this, current!!, this, files).also {
            frame.addView(it.view, MATCH_PARENT, MATCH_PARENT)
            later?.invoke(it)
            later = null
        }
    }

    private fun remove(server: Server) {
        if (server.origin == page?.server?.origin) {
            frame.removeView(page?.view)
            page?.close()
            page = null
            notice = null
        }
        busy = true
        removing = server
        wipe(this, server) {
            busy = false
            removing = null
            servers.forget(server)
            list = servers.all
            current = servers.current
            if (list.isEmpty()) show(Screen.Welcome)
        }
    }

    private fun keep(server: Server) {
        servers.keep(server)
        list = servers.all
        if (current?.origin == server.origin) current = server
    }

    /** something slow, away from the screen. What went wrong is said on the screen that asked. */
    private fun <T> work(task: () -> T, failed: (String) -> Unit = { error = it }, done: (T) -> Unit) {
        if (busy) return
        busy = true
        error = null
        network.execute {
            val result = runCatching(task)
            ui.post {
                busy = false
                result.fold(done) { failed(if (it is ServerProblem) it.message!! else "Something went wrong. Try again.") }
            }
        }
    }

    // ---- what's on screen ----

    /** what's in the way of the page, which is still so after a look at the servers */
    private var notice: Screen.Notice? = null

    private fun show(next: Screen?) {
        error = null
        screen = next
        screens.visibility = if (next == null) View.GONE else View.VISIBLE
        frame.visibility = if (next == null) View.VISIBLE else View.INVISIBLE
        if (next != null) settled = true
        bars()
    }

    private fun notice(title: String, text: String, button: String, changeServer: Boolean = true, act: () -> Unit) {
        notice = Screen.Notice(title, text, button, act, changeServer)
        show(notice)
    }

    private fun oldWebView() = Screen.Notice(
        "One update first", "Sage needs a newer Android System WebView, the part of Android that shows web pages.", "Update it", changeServer = false,
        act = {
            val name = WebViewCompat.getCurrentWebViewPackage(this)?.packageName ?: "com.google.android.webview"
            try {
                startActivity(Intent(Intent.ACTION_VIEW, "market://details?id=$name".toUri()))
            } catch (_: ActivityNotFoundException) {
                browse(this, "https://play.google.com/store/apps/details?id=$name".toUri())
            }
        },
    )

    private fun dress(look: Look, veil: Int? = null, sheet: Int? = null) {
        fun dimmed(colour: Int) = if (veil == null) colour else ColorUtils.compositeColors(veil, colour)
        edges.look = look.copy(top = dimmed(look.top), bottom = sheet ?: dimmed(look.bottom))
        bars()
    }

    private fun bars() {
        val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        val dark = if (screen == null) edges.look?.dark ?: night else night
        WindowInsetsControllerCompat(window, root).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    // ---- what the page asks for ----

    override fun signIn(method: String?) {
        val server = page?.server ?: return
        try {
            browserTab().launch(authTab, signIn.begin(server, method), REDIRECT_SCHEME)
        } catch (_: ActivityNotFoundException) {
            page?.signInEnded("Signing in needs a web browser, and this phone has none.")
        }
    }

    /** the browser, with its bar in the colours of the page it opens */
    private fun browserTab(): AuthTabIntent {
        fun bar(colour: Int) = AuthTabColorSchemeParams.Builder().setToolbarColor(colour).setNavigationBarColor(colour).build()
        return AuthTabIntent.Builder()
            .setColorSchemeParams(CustomTabsIntent.COLOR_SCHEME_LIGHT, bar(Day.paper.toArgb()))
            .setColorSchemeParams(CustomTabsIntent.COLOR_SCHEME_DARK, bar(Night.paper.toArgb()))
            .build()
    }

    private fun finishSignIn(redirect: Uri) = work({ signIn.finish(redirect) }, failed = { why ->
        if (screen == null) page?.signInEnded(why) else error = why
    }) { origin ->
        val server = list.find { it.origin == origin }
        if (server == null) page?.signInEnded(null)
        else if (page?.server?.origin == origin) {
            notice = null
            page?.open()
            show(null)
        } else open(server)
    }

    override fun chooseServer() = show(Screen.Servers)

    override fun leave() {
        moveTaskToBack(true)
    }

    override fun look(look: Look, veil: Int?, sheet: Int?) {
        settled = true
        arrived()
        dress(look, veil, sheet)
        val server = current ?: return
        page?.view?.setBackgroundColor(look.bottom)
        if (server.look != look) keep(server.copy(look = look))
    }

    override fun arrived() {
        if (notice == null) return
        notice = null
        if (screen is Screen.Notice) show(null)
    }

    override fun failed(problem: Problem, status: Int) {
        val host = page?.server?.host ?: return
        when (problem) {
            Problem.OFFLINE -> notice("Can’t reach your notes", "$host didn’t answer. Check your connection. Once Sage has opened on this phone, it works without one.", "Try again") { retry() }
            Problem.BROKEN -> notice("Something’s wrong there", "$host answered with an error ($status). Your notes on this phone are safe.", "Try again") { retry() }
            Problem.SILENT -> notice("Sage didn’t start", "Part of it is missing on this phone, and $host isn’t sending it. Your notes here are safe.", "Try again") { retry() }
            Problem.SIGNED_OUT -> notice("Sign in to open your notes", "You’ll go to your browser and come straight back.", "Sign in") { signIn(null) }
        }
    }

    private fun retry() {
        page?.reload()
    }

    override fun crashed() {
        val server = page?.server ?: return
        val path = page?.view?.url?.removePrefix(server.origin)?.takeIf { it.startsWith("/") } ?: "/"
        val again = SystemClock.elapsedRealtime() - crashed < 10_000
        crashed = SystemClock.elapsedRealtime()
        if (!again) return open(server, path)
        create(server)
        notice("Sage stopped", "The page closed by itself, twice. Your notes on this phone are safe.", "Open it again") { open(server) }
    }

    override fun fill(view: View?) {
        full?.let(root::removeView)
        full = view
        val bars = WindowInsetsControllerCompat(window, root)
        if (view != null) {
            root.addView(view, MATCH_PARENT, MATCH_PARENT)
            bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            bars.hide(systemBars())
        } else bars.show(systemBars())
    }

    override fun chooseFile(params: WebChromeClient.FileChooserParams, done: ValueCallback<Array<Uri>>): Boolean {
        choosing?.onReceiveValue(null)
        choosing = done
        val types = params.acceptTypes.flatMap { it.split(',') }.map { it.trim() }.filter { it.isNotEmpty() }
            .map { if (it.startsWith(".")) MimeTypeMap.getSingleton().getMimeTypeFromExtension(it.drop(1).lowercase()) ?: "*/*" else it }.distinct()
        val several = params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
        val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).apply {
            type = types.singleOrNull() ?: "*/*"
            if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, several)
        }
        val choose = Intent.createChooser(pick, params.title)
        if (types.isEmpty() || types.any { it == "*/*" || it.startsWith("image/") }) {
            val file = File(File(cacheDir, "photos").apply { mkdirs() }, "Photo ${System.currentTimeMillis()}.jpg")
            photo = file
            val camera = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, shared(file))
            val photos = if (Build.VERSION.SDK_INT < 33) null else Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                type = "image/*"
                if (several) putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit())
            }
            choose.putExtra(Intent.EXTRA_INITIAL_INTENTS, listOfNotNull(camera, photos).toTypedArray())
        }
        return try {
            chooser.launch(choose)
            true
        } catch (_: ActivityNotFoundException) {
            choosing = null
            false
        }
    }

    private fun shared(file: File): Uri = FileProvider.getUriForFile(this, "$packageName.files", file)
}
