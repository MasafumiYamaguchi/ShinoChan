package dev.shinochan.app

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException

// What came of one choice: a text, why not, or neither (nothing was chosen).
data class Picked(val name: String? = null, val text: String? = null, val refusal: String? = null)

fun ContentResolver.nameOf(uri: Uri): String? =
    query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { if (it.moveToFirst()) it.getString(0) else null }

// One text file through the system's picker: the app gets that file and can see no other,
// so it needs no storage permission.
class TextPicker(private val activity: ComponentActivity) {
    private var answer: ((Picked) -> Unit)? = null
    private val picker = activity.registerForActivityResult(OpenDocument(), ::chosen)

    fun pick(done: (Picked) -> Unit) = activity.runOnUiThread {
        // One picker at a time: a second tap gets nothing.
        if (answer != null) return@runOnUiThread done(Picked())
        answer = done
        picker.launch(TYPES)
    }

    private fun chosen(uri: Uri?) {
        val done = answer ?: return
        answer = null
        if (uri == null) return done(Picked())
        // The file may be far away (a cloud's): not on the main thread.
        Thread {
            done(
                try {
                    read(uri)
                } catch (e: Exception) {
                    // Whatever the app that has the file throws.
                    Picked(refusal = "unreadable")
                },
            )
        }.start()
    }

    private fun read(uri: Uri): Picked {
        val resolver = activity.contentResolver
        val name = resolver.nameOf(uri) ?: "file"
        if (!isText(name, resolver.getType(uri))) return Picked(refusal = "not-text")
        val bytes = resolver.openInputStream(uri)?.use(::readSome) ?: return Picked(refusal = "unreadable")
        return decode(name, bytes)
    }

    companion object {
        const val MAX_BYTES = 64 * 1024
        private val TYPES = arrayOf("text/*", "application/json")
        private val ENDINGS = setOf("txt", "md", "markdown", "csv", "json")

        // Not every app knows the type of a .md: its ending counts as well.
        fun isText(name: String, type: String?): Boolean =
            type?.startsWith("text/") == true ||
                type == "application/json" ||
                name.substringAfterLast('.', "").lowercase() in ENDINGS

        // One byte more than allowed is enough to know that it is too big.
        fun readSome(from: InputStream): ByteArray {
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (out.size() <= MAX_BYTES) {
                val n = from.read(buffer, 0, minOf(buffer.size, MAX_BYTES + 1 - out.size()))
                if (n < 0) break
                out.write(buffer, 0, n)
            }
            return out.toByteArray()
        }

        fun decode(name: String, bytes: ByteArray): Picked {
            if (bytes.size > MAX_BYTES) return Picked(refusal = "too-big")
            val text = try {
                // A decoder of its own throws on what is not UTF-8; String(bytes) hides it.
                Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()
            } catch (e: CharacterCodingException) {
                return Picked(refusal = "not-text")
            }
            if ('\u0000' in text) return Picked(refusal = "not-text")
            return Picked(name, text.removePrefix("﻿"))
        }
    }
}
