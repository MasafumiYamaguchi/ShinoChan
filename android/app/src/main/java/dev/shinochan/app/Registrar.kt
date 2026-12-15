package dev.shinochan.app

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONException
import org.json.JSONObject

// The two routes that tell the PC where to send its signals (docs/connection.md, 「通知」).
// Answers, as the page reads them (src/native/notify.ts PcAnswer):
//   "on", "no_key", "unhealthy"   the PC has the token (and says whether it can send)
//   "none"                        no such route: an older PC, or notifications off there
//   "removed"                     the PC does not know this phone any more
//   "lost"                        no answer: tried again later
class PushDoor(client: OkHttpClient) {
    private val client = client.newBuilder().callTimeout(NoticeFetcher.CALL_TIMEOUT_S, TimeUnit.SECONDS).build()

    fun put(link: Link, fcmToken: String): String {
        val body = JSONObject().put("service", "fcm").put("token", fcmToken).toString()
        return call(link, "PUT", body) { code, o ->
            when {
                code == 200 && o.optString("push") == "on" -> "on"
                code == 200 && o.optString("push") == "off" ->
                    o.optString("reason").takeIf { it == "no_key" || it == "unhealthy" } ?: "unhealthy"
                else -> null
            }
        }
    }

    // true: the PC sends no more (or never did).
    fun delete(link: Link): Boolean =
        call(link, "DELETE", null) { code, _ -> if (code == 200) "done" else null } in setOf("done", "none")

    private fun call(link: Link, method: String, json: String?, read: (Int, JSONObject) -> String?): String {
        val request = Request.Builder()
            .url("${link.base}/v1/push")
            .header("Authorization", "Bearer ${link.token}")
            .method(method, json?.toRequestBody(JSON))
            .build()
        return try {
            client.newCall(request).execute().use { res ->
                val o = try {
                    JSONObject(res.body?.string().orEmpty())
                } catch (e: JSONException) {
                    JSONObject()
                }
                // The PC's own words only: a tunnel's 404 or a sign-in page has none.
                val error = o.optString("error")
                read(res.code, o) ?: when {
                    res.code == 401 && error.isNotEmpty() -> "removed"
                    res.code == 404 && error.isNotEmpty() -> "none"
                    else -> "lost"
                }
            }
        } catch (e: IOException) {
            "lost"
        }
    }

    private companion object {
        val JSON = "application/json".toMediaType()
    }
}

// Whether the phone wants the PC's signals, and telling the PC so. Called at each new link
// (the app's start, a restored link, a pairing: src/state/link.ts), when turned on in the
// settings, and when FCM gives a new token. What did not get through is tried again at the
// next start, or when the PC answers (src/state/link.ts calls retry()).
class Registrar(private val context: Context, private val keep: Keep, client: OkHttpClient) {
    private val prefs = context.getSharedPreferences("notify", Context.MODE_PRIVATE)
    private val door = PushDoor(client)

    // One at a time, in order: a turning off is not overtaken by a registration before it.
    private val worker = Executors.newSingleThreadExecutor()

    // This build has the Firebase project's settings (App.kt started it).
    val supported get() = FirebaseApp.getApps(context).isNotEmpty()

    var enabled: Boolean
        get() = prefs.getBoolean(ENABLED, false)
        private set(on) = prefs.edit().putBoolean(ENABLED, on).apply()

    fun status(): String = when {
        !supported -> "unsupported"
        !enabled -> "off"
        !Notices.allowed(context) -> "denied"
        else -> "on"
    }

    // done(status, what the PC said, or "" when it was not asked).
    fun enable(on: Boolean, done: (String, String) -> Unit) {
        if (!supported) return done("unsupported", "")
        enabled = on
        if (on) register { done(status(), it) }
        else worker.execute {
            keep.remove(PENDING)
            Link.of(keep)?.let(door::delete)
            // A token that is not used is not kept either.
            @Suppress("DEPRECATION") // See PushService.onNewToken.
            FirebaseMessaging.getInstance().deleteToken()
            done(status(), "")
        }
    }

    fun register(done: (String) -> Unit = {}) {
        if (!supported || !enabled) return done("")
        // Not shown, so not asked for: the PC says it there instead.
        if (!Notices.allowed(context)) {
            worker.execute {
                Link.of(keep)?.let(door::delete)
                done("")
            }
            return
        }
        @Suppress("DEPRECATION") // See PushService.onNewToken.
        FirebaseMessaging.getInstance().token.addOnCompleteListener(worker) { task ->
            val token = if (task.isSuccessful) task.result else null
            done(if (token.isNullOrEmpty()) pending("lost") else put(token))
        }
    }

    fun retry() {
        if (keep.get(PENDING) != null) register()
    }

    // FCM's token changed (PushService). On the worker: the service's thread may be waited on.
    fun newToken(token: String) {
        if (supported && enabled && Notices.allowed(context)) worker.execute { put(token) }
    }

    private fun put(token: String): String {
        val link = Link.of(keep) ?: return pending("")
        return pending(door.put(link, token))
    }

    private fun pending(answer: String): String {
        if (answer == "lost") keep.set(PENDING, "1") else keep.remove(PENDING)
        return answer
    }

    private companion object {
        const val ENABLED = "enabled"
        const val PENDING = "push-pending"
    }
}
