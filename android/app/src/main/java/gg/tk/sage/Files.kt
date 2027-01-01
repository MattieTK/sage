package gg.tk.sage

import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.Executors

/**
 * Files the page hands over (src/app/bridge.ts): a name, then its bytes, then the end. They're written to Downloads,
 * or to the app's cache and shown in whichever app opens that kind of file.
 */
class Files(private val context: Context) {
    private class Incoming(val id: Int, val name: String, val mime: String, val open: Boolean, val uri: Uri, val out: OutputStream)

    private val disk = Executors.newSingleThreadExecutor()
    private val ui = Handler(Looper.getMainLooper())
    private val opened = File(context.cacheDir, "opened")
    private var incoming: Incoming? = null

    init {
        disk.execute { opened.deleteRecursively() }
    }

    fun begin(message: JSONObject) = disk.execute {
        drop()
        val name = safeName(message.optString("name"))
        val mime = message.optString("mime").ifEmpty { "application/octet-stream" }
        val open = message.optBoolean("open")
        try {
            val uri = if (open) {
                // each in a folder of its own, so two files with one name don't meet
                val file = File(File(opened, System.nanoTime().toString()).apply { mkdirs() }, name)
                file.createNewFile()
                FileProvider.getUriForFile(context, context.packageName + ".files", file)
            } else {
                val row = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, row) ?: throw IOException("No Downloads")
            }
            val out = context.contentResolver.openOutputStream(uri) ?: throw IOException("Not writable")
            incoming = Incoming(message.optInt("id"), name, mime, open, uri, out)
        } catch (_: Exception) {
            say("“$name” couldn’t be saved on this phone.")
        }
    }

    fun write(bytes: ByteArray) = disk.execute {
        val file = incoming ?: return@execute
        try {
            file.out.write(bytes)
        } catch (_: IOException) {
            drop()
            say("There isn’t room for “${file.name}” on this phone.")
        }
    }

    fun end(id: Int) = disk.execute {
        val file = incoming?.takeIf { it.id == id } ?: return@execute
        incoming = null
        try {
            file.out.close()
        } catch (_: IOException) {
            if (!file.open) context.contentResolver.delete(file.uri, null, null)
            return@execute say("There isn’t room for “${file.name}” on this phone.")
        }
        if (file.open) ui.post { show(file) }
        else {
            context.contentResolver.update(file.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            say("Saved to Downloads")
        }
    }

    /** a file that stopped partway */
    private fun drop() {
        val file = incoming ?: return
        incoming = null
        runCatching { file.out.close() }
        if (!file.open) runCatching { context.contentResolver.delete(file.uri, null, null) }
    }

    private fun show(file: Incoming) {
        // (a task of its own: this outlives the screen, and Android starts nothing from outside one without it)
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(file.uri, file.mime)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            say("No app on this phone opens “${file.name}”. You can download it instead.")
        }
    }

    private fun say(text: String) {
        ui.post { Toast.makeText(context, text, Toast.LENGTH_LONG).show() }
    }
}

/** a name that stays in its folder, whatever a page calls the file */
fun safeName(name: String): String =
    name.map { if (it in "/\\:*?\"<>|" || it.isISOControl()) '_' else it }.joinToString("").trim().trimStart('.').takeLast(120).ifEmpty { "file" }
