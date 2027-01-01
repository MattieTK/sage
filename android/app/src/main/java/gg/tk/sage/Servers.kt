package gg.tk.sage

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.IDN
import java.net.URI
import java.net.URISyntaxException
import java.net.URL

const val HOSTED = "https://sage.tk.gg"

/** One Sage: the hosted one, or somebody's own. Each keeps its own accounts, notes and sign-in, here as on the web. */
data class Server(
    val origin: String,
    /** signs people in with Cloudflare Access, which stands in front of every page */
    val access: Boolean = false,
    /** the page's colours when it was last open, so the app opens in them */
    val look: Look? = null,
) {
    /** `notes.example.com`, or `localhost:5173` */
    val host: String get() = origin.substringAfter("://")
    val hosted: Boolean get() = origin == HOSTED
}

data class Look(val top: Int, val bottom: Int, val dark: Boolean)

/** the servers added on this phone, and the one in use */
class Servers(context: Context) {
    private val prefs = context.getSharedPreferences("servers", Context.MODE_PRIVATE)

    var all: List<Server> = read()
        private set

    var current: Server?
        get() = prefs.getString("current", null).let { origin -> all.find { it.origin == origin } }
        set(value) = prefs.edit().putString("current", value?.origin).apply()

    /** add a server, or take in what's new about one */
    fun keep(server: Server) {
        all = if (all.any { it.origin == server.origin }) all.map { if (it.origin == server.origin) server else it } else all + server
        write()
    }

    fun forget(server: Server) {
        all = all.filter { it.origin != server.origin }
        write()
        if (prefs.getString("current", null) == server.origin) current = null
    }

    private fun read(): List<Server> {
        val list = JSONArray(prefs.getString("all", "[]"))
        return List(list.length()) { i ->
            val s = list.getJSONObject(i)
            Server(
                s.getString("origin"),
                s.optBoolean("access"),
                s.optJSONObject("look")?.let { Look(it.getInt("top"), it.getInt("bottom"), it.getBoolean("dark")) },
            )
        }
    }

    private fun write() {
        val list = JSONArray()
        for (s in all) list.put(JSONObject().apply {
            put("origin", s.origin)
            put("access", s.access)
            s.look?.let { put("look", JSONObject().put("top", it.top).put("bottom", it.bottom).put("dark", it.dark)) }
        })
        prefs.edit().putString("all", list.toString()).apply()
    }
}

/** why a server can't be used, in words for the person who typed its address */
class ServerProblem(message: String) : Exception(message)

/**
 * The origin in what someone typed or pasted: a bare name, or any page's address. HTTPS, because Sage keeps an
 * encrypted copy on the phone and browsers only allow that over a secure connection. A development server on this
 * device (`adb reverse`) is the exception.
 */
fun originOf(typed: String): String? {
    val text = typed.trim()
    if (text.isEmpty() || text.any { it.isWhitespace() }) return null
    val local = Regex("^(http://)?localhost(:\\d+)?(/.*)?$", RegexOption.IGNORE_CASE).matches(text)
    val uri = try {
        URI(if ("://" in text) text else (if (local) "http://" else "https://") + text)
    } catch (_: URISyntaxException) {
        return null
    }
    // URI only reads plain names: one in another script has an authority and no host
    val authority = uri.rawAuthority ?: uri.authority ?: return null
    if ('@' in authority) return null
    val name = authority.substringBefore(':').lowercase()
    val port = authority.substringAfter(':', "")
    val host = try {
        IDN.toASCII(name, IDN.USE_STD3_ASCII_RULES)
    } catch (_: IllegalArgumentException) {
        return null
    }
    if (host.isEmpty() || (!local && '.' !in host) || (port.isNotEmpty() && port.toIntOrNull() !in 1..65535)) return null
    val scheme = if (local) "http" else "https"
    val shown = if (port.isEmpty() || port == "443" && !local) "" else ":$port"
    return "$scheme://$host$shown"
}

/** Ask a server what it is. Blocking. */
fun findServer(origin: String): Server {
    val reply = try {
        request(origin, "/api/v1/app")
    } catch (_: IOException) {
        throw ServerProblem("Couldn’t reach ${origin.substringAfter("://")}. Check the address and your connection.")
    }
    val said = reply.json
    if (reply.status == 200 && said?.optString("app") == "sage") {
        // a hosted Sage names its main address, where its sign-ins belong
        return Server(originOf(said.optString("origin")) ?: origin, said.optString("signIn") == "access")
    }
    throw ServerProblem(when {
        reply.location?.contains(".cloudflareaccess.com/") == true ->
            "Cloudflare Access is blocking the app. Add a bypass policy for /api/v1 on this site, as Sage’s own installer does."
        // an earlier Sage takes the address for its API, and asks for a token
        reply.status == 401 && said?.optString("error").orEmpty().contains("API token") ->
            if (origin == HOSTED) "${origin.substringAfter("://")} isn’t ready for the app yet. Try again soon."
            else "This Sage is from before the Android app. Update it, then try again."
        else -> "There’s no Sage at ${origin.substringAfter("://")}."
    })
}

class Reply(val status: Int, val json: JSONObject?, val location: String?)

/** a small JSON request, without cookies and without following redirects */
fun request(origin: String, path: String, body: JSONObject? = null): Reply {
    val http = URL(origin + path).openConnection() as HttpURLConnection
    try {
        http.instanceFollowRedirects = false
        http.connectTimeout = 10_000
        http.readTimeout = 15_000
        http.setRequestProperty("Accept", "application/json")
        http.setRequestProperty("User-Agent", USER_AGENT)
        if (body != null) {
            http.doOutput = true
            http.setRequestProperty("Content-Type", "application/json")
            http.outputStream.use { it.write(body.toString().toByteArray()) }
        }
        val status = http.responseCode
        val stream = if (status >= 400) http.errorStream else http.inputStream
        // anything can be at the other end: read no more than an answer of Sage's could be
        val text = stream?.use { it.readNBytesCompat(64 * 1024) }?.toString(Charsets.UTF_8).orEmpty()
        val json = try {
            JSONObject(text)
        } catch (_: JSONException) {
            null
        }
        return Reply(status, json, http.getHeaderField("Location"))
    } finally {
        http.disconnect()
    }
}

private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (out.size() < limit) {
        val n = read(buffer, 0, minOf(buffer.size, limit - out.size()))
        if (n < 0) break
        out.write(buffer, 0, n)
    }
    return out.toByteArray()
}

/** how the app names itself to servers, as in their list of sessions */
val USER_AGENT = "SageAndroid/${BuildConfig.VERSION_NAME}"
