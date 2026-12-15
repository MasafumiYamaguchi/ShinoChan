package dev.shinochan.app

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import java.io.IOException
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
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

// What the Registrar needs of the phone: Android and Firebase here, stand-ins in its tests.
interface PushPhone {
    // This build has the Firebase project's settings (App.kt started it).
    val supported: Boolean

    // The phone lets the app show notifications.
    fun allowed(): Boolean

    // FCM's token for this app, or null. Blocking.
    fun token(): String?

    // Forgets the token (a new one comes when turned on again). Blocking; false: not done.
    fun dropToken(): Boolean

    // FCM's own registration at each start: on only while notifications are.
    fun autoInit(on: Boolean)

    fun link(): Link?

    // Small flags that survive the app: "enabled", and what is still to tell the PC.
    fun flag(name: String): Boolean
    fun setFlag(name: String, on: Boolean)
}

// Whether the phone wants the PC's signals, and telling the PC so. Called at each new link
// (the app's start, a restored link, a pairing: src/state/link.ts), when turned on in the
// settings, and when FCM gives a new token. What did not get through (a registration, or
// a turning off) is tried again when the PC answers (src/state/link.ts calls retry()).
class Registrar(
    private val phone: PushPhone,
    private val door: PushDoor,
    // One at a time, in order: a turning off is never overtaken by a registration asked for
    // before it, and each job reads `enabled` when it runs.
    private val worker: Executor = Executors.newSingleThreadExecutor(),
) {
    val supported get() = phone.supported

    val enabled get() = phone.flag(ENABLED)

    fun status(): String = when {
        !supported -> "unsupported"
        !enabled -> "off"
        !phone.allowed() -> "denied"
        else -> "on"
    }

    // done(status, what the PC said, or "" when it was not asked). On the worker.
    fun enable(on: Boolean, done: (String, String) -> Unit) {
        if (!supported) return done("unsupported", "")
        phone.setFlag(ENABLED, on)
        phone.autoInit(on)
        if (on) register { done(status(), it) }
        else worker.execute {
            unregister(dropToken = true)
            done(status(), "")
        }
    }

    fun register(done: (String) -> Unit = {}) {
        if (!supported) return done("")
        worker.execute { done(registerNow()) }
    }

    // What did not get through is tried again.
    fun retry() {
        if (!supported) return
        worker.execute {
            if (phone.flag(PENDING_DELETE) && !wanted()) unregister(dropToken = !enabled)
            else if (phone.flag(PENDING_PUT) && wanted()) registerNow()
        }
    }

    // FCM's token changed (PushService). On the worker: the service's thread may be waited on.
    fun newToken(token: String) {
        if (supported) worker.execute { if (wanted()) put(token) }
    }

    // On, and the phone would show them.
    private fun wanted() = enabled && phone.allowed()

    private fun registerNow(): String {
        if (!enabled) return ""
        // Not shown, so not asked for: the PC says it there instead.
        if (!phone.allowed()) {
            unregister(dropToken = false)
            return ""
        }
        val token = phone.token()
        // Turned off while the token was coming.
        if (!enabled) return ""
        if (token.isNullOrEmpty()) {
            phone.setFlag(PENDING_PUT, true)
            return "lost"
        }
        return put(token)
    }

    private fun put(token: String): String {
        if (!wanted()) return ""
        val link = phone.link()
        val answer = if (link == null) "" else door.put(link, token)
        phone.setFlag(PENDING_PUT, answer == "lost")
        if (answer != "lost") phone.setFlag(PENDING_DELETE, false)
        return answer
    }

    private fun unregister(dropToken: Boolean) {
        phone.setFlag(PENDING_PUT, false)
        val link = phone.link()
        val told = link == null || door.delete(link)
        val dropped = !dropToken || phone.dropToken()
        phone.setFlag(PENDING_DELETE, !(told && dropped))
    }

    companion object {
        const val ENABLED = "enabled"
        const val PENDING_PUT = "push-pending"
        const val PENDING_DELETE = "push-delete-pending"
    }
}

// The phone's side, on Android and Firebase.
class AndroidPushPhone(private val context: Context, private val keep: Keep) : PushPhone {
    private val prefs = context.getSharedPreferences("notify", Context.MODE_PRIVATE)

    override val supported get() = FirebaseApp.getApps(context).isNotEmpty()

    override fun allowed() = Notices.allowed(context)

    // Firebase Messaging 26 marks the token API old, for its register() with an installation
    // id; the token is what the PC takes (docs/connection.md), and it is still the default.
    @Suppress("DEPRECATION")
    override fun token(): String? = try {
        Tasks.await(FirebaseMessaging.getInstance().token, WAIT_S, TimeUnit.SECONDS)
    } catch (e: ExecutionException) {
        null
    } catch (e: TimeoutException) {
        null
    } catch (e: InterruptedException) {
        null
    }

    @Suppress("DEPRECATION")
    override fun dropToken(): Boolean = try {
        Tasks.await(FirebaseMessaging.getInstance().deleteToken(), WAIT_S, TimeUnit.SECONDS)
        true
    } catch (e: ExecutionException) {
        false
    } catch (e: TimeoutException) {
        false
    } catch (e: InterruptedException) {
        false
    }

    override fun autoInit(on: Boolean) {
        FirebaseMessaging.getInstance().isAutoInitEnabled = on
    }

    override fun link() = Link.of(keep)

    // "enabled" is no secret; what is left to tell the PC is kept with the link.
    override fun flag(name: String) =
        if (name == Registrar.ENABLED) prefs.getBoolean(name, false) else keep.get(name) != null

    override fun setFlag(name: String, on: Boolean) {
        if (name == Registrar.ENABLED) prefs.edit().putBoolean(name, on).apply()
        else if (on) keep.set(name, "1")
        else keep.remove(name)
    }

    private companion object {
        const val WAIT_S = 20L
    }
}
