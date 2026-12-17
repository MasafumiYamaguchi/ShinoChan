package dev.shinochan.app

import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONException
import org.json.JSONObject

// What the host asks the PC itself for an app (docs/connection.md, 「道具」): its HTML and its
// saved values, and the values written back. The page only says which app; the token stays
// here, and never reaches the WebView. Plain and blocking: called off the main thread.
class AppDoor(client: OkHttpClient, private val link: () -> Link?) {
    private val client = client.newBuilder().callTimeout(CALL_TIMEOUT_S, TimeUnit.SECONDS).build()

    sealed interface Got<out T> {
        data class Ok<T>(val value: T) : Got<T>

        // 'unknown' (no such app), 'none' (no apps on the PC), 'no-memory', 'removed' (the PC
        // does not know the phone), 'too_large', 'lost' (no answer, or not one to use).
        // detail: for 'lost', what it was (src/native/apps.ts, readLost): "http:<status>[:<error>]",
        // "shape:<status>" or "net:<exception>". Not part of equality.
        data class No(val why: String) : Got<Nothing> {
            var detail = ""
                private set

            fun with(detail: String) = apply { this.detail = detail }
        }
    }

    fun doc(id: String): Got<AppDoc> = call(id, "") { AppDoc.read(it, id) }

    fun kv(id: String): Got<JSONObject> = call(id, "/kv") {
        try {
            JSONObject(it).getJSONObject("kv")
        } catch (e: JSONException) {
            null
        }
    }

    // body: {"set": {...}}, within AppRules.PUT_MAX bytes.
    fun put(id: String, body: String): Got<Unit> =
        call(id, "/kv", body.toRequestBody(JSON)) { Unit }

    private fun <T> call(id: String, path: String, put: okhttp3.RequestBody? = null, read: (String) -> T?): Got<T> {
        val route = routeOf(id, path) ?: return Got.No("unknown")
        val at = link() ?: return Got.No("removed")
        val request = Request.Builder()
            .url("${at.base}$route")
            .header("Authorization", "Bearer ${at.token}")
            .apply { if (put != null) put(put) }
            .build()
        return try {
            client.newCall(request).execute().use { res ->
                val body = res.body?.string().orEmpty()
                if (res.code == 200) read(body)?.let { Got.Ok(it) } ?: Got.No("lost").with("shape:200")
                else Got.No(whyOf(res.code, body)).with("http:${res.code}${errorOf(body).let { if (it.isEmpty()) "" else ":$it" }}")
            }
        } catch (e: IOException) {
            Got.No("lost").with("net:${e.javaClass.simpleName}")
        }
    }

    companion object {
        // All the host asks the PC for an app: the app, and its saved values. Nothing else is
        // reachable from a mini-app (not her mails' sends, docs/connection.md 「送る前の確認」:
        // AppBridgeTest.kt).
        val ROUTES = setOf("", "/kv")

        fun routeOf(id: String, path: String): String? =
            if (AppRules.APP_ID.matches(id) && path in ROUTES) "/v1/apps/$id$path" else null

        // An app is up to 64 KiB, over Tailscale.
        const val CALL_TIMEOUT_S = 20L
        private val JSON = "application/json".toMediaType()

        // The PC's own words (a tunnel's 404 has none), as src/door/client.ts reads them.
        private fun errorOf(body: String): String = try {
            JSONObject(body).optString("error").filter { it.isLetterOrDigit() || it == '_' }.take(40)
        } catch (e: JSONException) {
            ""
        }

        fun whyOf(code: Int, body: String): String {
            val error = errorOf(body)
            return when {
                code == 401 && error == "unauthorized" -> "removed"
                code == 404 && error == "unknown" -> "unknown"
                code == 404 && error == "no_memory" -> "no-memory"
                code == 404 && error == "no_route" -> "none"
                code == 413 && error == "too_large" -> "too_large"
                else -> "lost"
            }
        }
    }
}
