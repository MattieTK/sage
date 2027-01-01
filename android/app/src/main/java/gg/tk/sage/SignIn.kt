package gg.tk.sage

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.webkit.CookieManager
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom

/** the address the browser comes back to. The manifest claims it, and worker/app-sign-in.ts sends people there. */
const val REDIRECT_SCHEME = "gg.tk.sage"

/**
 * Signing in happens in the phone's browser, which has the person's logins and passkeys, and which login providers
 * insist on. It comes back with a one-time code that only works with a secret made here (worker/app-sign-in.ts).
 */
class SignIn(context: Context) {
    // on disk, because Android may close the app while the browser is in front of it
    private val prefs = context.getSharedPreferences("sign-in", Context.MODE_PRIVATE)

    /** where to send the browser to sign in to this server */
    fun begin(server: Server, method: String?): Uri {
        val verifier = encode(ByteArray(32).also { SecureRandom().nextBytes(it) })
        // (`commit`: written before the browser opens, not soon after)
        prefs.edit().putString("origin", server.origin).putString("verifier", verifier).commit()
        val challenge = encode(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        return Uri.parse(server.origin).buildUpon().path("/authorize/app").appendQueryParameter("challenge", challenge)
            .apply { if (method != null) appendQueryParameter("provider", method) }.build()
    }

    /**
     * Trade what the browser came back with for a sign-in, and keep it where the web view looks. Blocking.
     * Returns the server's origin, or null when this phone wasn't signing in: a link anyone could have made.
     */
    fun finish(redirect: Uri): String? {
        val origin = prefs.getString("origin", null)
        val verifier = prefs.getString("verifier", null)
        val code = if (redirect.isHierarchical) redirect.getQueryParameter("code") else null
        if (origin == null || verifier == null || code == null) return null
        val reply = try {
            request(origin, "/api/v1/app/session", JSONObject().put("code", code).put("verifier", verifier))
        } catch (_: IOException) {
            throw ServerProblem("Couldn’t reach ${origin.substringAfter("://")} to finish signing in. Try again.")
        }
        prefs.edit().clear().apply()
        val given = reply.json?.optJSONArray("cookies")
        if (reply.status != 200 || given == null) throw ServerProblem(reply.json?.optString("error").orEmpty().ifEmpty { "Signing in didn’t finish. Try again." })
        val cookies = CookieManager.getInstance()
        for (i in 0 until given.length()) cookies.setCookie(origin, given.getString(i))
        cookies.flush()
        return origin
    }

    private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
}
