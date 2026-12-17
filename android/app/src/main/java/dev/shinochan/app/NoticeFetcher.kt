package dev.shinochan.app

import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONException
import org.json.JSONObject

// What the PC sends over FCM: a kind and an id, never the words (docs/connection.md, 「通知」).
data class Signal(val kind: String, val id: String) {
    companion object {
        val KINDS = setOf("reply", "reminder", "talk", "test", "app", "send")
        private val UUID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

        fun isId(id: String) = UUID.matches(id)

        // Anything else is dropped without a word.
        fun of(data: Map<String, String>): Signal? {
            val kind = data["k"] ?: return null
            val id = data["id"] ?: return null
            if (data["v"] != "1" || kind !in KINDS || !UUID.matches(id)) return null
            return Signal(kind, id)
        }
    }
}

// A notice as the PC gives it (POST /v1/notices/{id}/take).
data class Notice(
    val id: String,
    val kind: String,
    val text: String?,
    // A reply's: "stop" she said it (the usual end), "failed" there is none (text null).
    val reason: String?,
    val seen: Boolean,
    // A mail waiting for 「送る」 ('send'): the send it is about (docs/connection.md,
    // 「送る前の確認」). Without one, the notice's own id is the send's.
    val sendId: String? = null,
    // It said one that is not an id: a tap opens the conversation, not a confirm screen.
    val badSendId: Boolean = false,
) {
    companion object {
        fun read(body: String): Notice? = try {
            val o = JSONObject(body)
            // Not optString: Android's gives "null" for a JSON null.
            val said = if (o.has("sendId") && !o.isNull("sendId")) o.opt("sendId") else null
            val sendId = (said as? String)?.takeIf { SendRules.ID.matches(it) }
            val id = o.getString("id")
            val kind = o.getString("kind")
            if (kind !in Signal.KINDS) null
            else Notice(
                id = id,
                kind = kind,
                text = if (o.isNull("text")) null else o.getString("text"),
                reason = o.optString("reason").ifEmpty { null },
                seen = o.optBoolean("seen", false),
                sendId = sendId.takeIf { kind == "send" },
                badSendId = kind == "send" && said != null && sendId == null,
            )
        } catch (e: JSONException) {
            null
        }
    }
}

sealed interface Taken {
    data class Got(val notice: Notice) : Taken

    // Withdrawn, unknown, or the phone is not paired: nothing to show.
    data object Gone : Taken

    // No answer (no signal, the PC asleep or off, Tailscale not connected).
    data object Failed : Taken

    // Not asked for: the phone would not show it (notifications are off, or not allowed).
    // Left on the PC, which says it there in time.
    data object Left : Taken
}

// Where a notice goes once it is taken.
interface NoticeOutput {
    // The app is on the screen: it shows the notice itself (JS event shinoNotice).
    fun inFront(): Boolean
    // The phone lets the app show notifications.
    fun canShow(): Boolean
    fun passToApp(id: String)
    fun show(notice: Notice)
    // The words could not be taken: that there is something, and that opening the app shows it.
    fun showContentless(signal: Signal)
}

// Takes the notice a signal names from the PC and shows it. Plain and blocking: it runs on
// the FCM service's own thread, which may wait this long.
class NoticeFetcher(
    client: OkHttpClient,
    private val link: () -> Link?,
    private val out: NoticeOutput,
    // Notifications are on in the settings: off, a late signal shows nothing.
    private val on: () -> Boolean = { true },
) {
    private val client = client.newBuilder().callTimeout(CALL_TIMEOUT_S, TimeUnit.SECONDS).build()

    fun handle(signal: Signal): Taken {
        if (!on() || (!out.inFront() && !out.canShow())) return Taken.Left
        val taken = take(signal.id)
        when (taken) {
            is Taken.Got -> when {
                // Seen already (on the PC, or here a moment ago), or not the one asked for.
                taken.notice.seen || taken.notice.id != signal.id -> Unit
                out.inFront() -> out.passToApp(taken.notice.id)
                else -> out.show(taken.notice)
            }
            Taken.Gone, Taken.Left -> Unit
            Taken.Failed -> if (out.inFront()) out.passToApp(signal.id) else out.showContentless(signal)
        }
        return taken
    }

    fun take(id: String): Taken {
        val at = link() ?: return Taken.Gone
        val request = Request.Builder()
            .url("${at.base}/v1/notices/$id/take")
            .header("Authorization", "Bearer ${at.token}")
            .post(ByteArray(0).toRequestBody())
            .build()
        return try {
            client.newCall(request).execute().use { res ->
                val body = res.body?.string().orEmpty()
                val error = try {
                    JSONObject(body).optString("error")
                } catch (e: JSONException) {
                    ""
                }
                when {
                    res.code == 200 -> Notice.read(body)?.let { Taken.Got(it) } ?: Taken.Failed
                    // The PC's own word (a tunnel's 404 has none): withdrawn, unknown, unpaired.
                    res.code in setOf(401, 404, 410) && error.isNotEmpty() -> Taken.Gone
                    else -> Taken.Failed
                }
            }
        } catch (e: IOException) {
            Taken.Failed
        }
    }

    companion object {
        // Below FCM's time for a message (about 10 s), as the app's own requests.
        const val CALL_TIMEOUT_S = 8L
    }
}
