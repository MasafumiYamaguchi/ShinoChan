package dev.shinochan.app

import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// A mail she made ready, held on the PC until it is sent from here (docs/connection.md,
// 「送る前の確認」). What is shown is what the PC sends: the phone hashes the canonical string
// it was given, byte for byte, and shows nothing when the hash is not the PC's. Its rules,
// apart from Android, are tested in SendsTest.kt.
object SendRules {
    // 「送る」 cannot be pressed this long after the mail is on the screen: a tap meant for
    // what was there before does not land on it.
    const val WAIT_MS = 700L

    // A send's id goes into a URL.
    val ID = Regex("^[A-Za-z0-9_-]{1,64}$")
    private val HASH = Regex("^[0-9a-f]{64}$")

    // Characters that change how a line reads without being seen: controls (Cc) and format
    // characters (Cf: direction marks, zero-width ones). The PC refuses them in the addresses,
    // names and subject, all but the emoji joiner U+200D in the subject; the phone does not
    // show a mail that has them anyway. The body is the PC's to send as it is.
    private const val ZWJ = 0x200D

    fun hidden(text: String, subject: Boolean = false): Boolean = text.codePoints().anyMatch {
        val type = Character.getType(it)
        (type == Character.CONTROL.toInt() || type == Character.FORMAT.toInt() || type == Character.SURROGATE.toInt()) &&
            !(subject && it == ZWJ)
    }

    fun sha256(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    // The PC's hash, lower-case hex, of exactly these bytes.
    fun matches(canonical: String, hash: String): Boolean =
        HASH.matches(hash) && MessageDigest.isEqual(sha256(canonical).toByteArray(), hash.toByteArray())

    // What the screen shows, read from the canonical string after its hash matched; null when
    // it is not one (then nothing is shown).
    fun read(canonical: String): SendView? = try {
        val o = JSONObject(canonical)
        val view = SendView(
            to = addresses(o.getJSONArray("to")) ?: return null,
            cc = addresses(o.getJSONArray("cc")) ?: return null,
            bcc = addresses(o.getJSONArray("bcc")) ?: return null,
            subject = o.getString("subject"),
            body = o.getString("body"),
            reply = text(o, "inReplyTo") != null || text(o, "threadId") != null,
            htmlDropped = o.getBoolean("htmlDropped"),
        )
        view.takeIf { it.to.isNotEmpty() && !hidden(it.subject, subject = true) }
    } catch (e: JSONException) {
        null
    }

    private fun text(o: JSONObject, key: String): String? =
        if (!o.has(key) || o.isNull(key)) null else o.optString(key).ifEmpty { null }

    private fun addresses(list: JSONArray): List<Address>? {
        val out = mutableListOf<Address>()
        for (i in 0 until list.length()) {
            val a = list.getJSONObject(i)
            val name = a.optString("name")
            val address = a.getString("address")
            if (!address.contains('@') || hidden(name) || hidden(address)) return null
            // Spaces inside an address would hide where it ends.
            if (address.any { it.isWhitespace() }) return null
            out += Address(name, address)
        }
        return out
    }
}

data class Address(val name: String, val address: String) {
    // The name and the whole address, always: the address is what the mail goes to.
    fun shown() = if (name.isBlank()) address else "$name <$address>"
}

// What the confirm screen shows: every address in full, the subject, the whole body.
data class SendView(
    val to: List<Address>,
    val cc: List<Address>,
    val bcc: List<Address>,
    val subject: String,
    val body: String,
    val reply: Boolean,
    val htmlDropped: Boolean,
)

// The words of the confirm screen.
object SendWords {
    const val TITLE = "送る前の確認"
    const val LOADING = "読んでいます…"
    const val SEND = "送る"
    const val CANCEL = "やめる"
    const val CLOSE = "閉じる"
    const val AGAIN = "もう一度送る"
    const val SENDING = "送っています…"
    const val CANCELLING = "やめています…"
    const val REPLY = "返信です（元のメールと同じスレッドに入ります）"
    const val HTML_DROPPED = "HTML の飾りは落として送ります"
    const val MISMATCH = "中身の確かめが合いませんでした。表示しません"
    const val UNREADABLE = "中身を読めませんでした。表示しません"
    const val NO_SUBJECT = "（件名なし）"

    // What GET /v1/sends/{id} could not give.
    fun fetchFailed(why: String) = when (why) {
        "no_send" -> "この確認はもうありません（期限が切れたか、PC が起動し直しました）"
        "none" -> "PC の側で、送る前の確認が使えません"
        "removed" -> "PC がこのスマホを覚えていません。つなぎ直してください"
        "unlinked" -> "PC につないでいません"
        else -> "PC から答えがありません"
    }

    // The state of a send that is not waiting any more (GET gives it).
    fun stateOf(state: String) = when (state) {
        "waiting" -> null
        "sent" -> "送りました"
        "failed" -> "送れませんでした"
        "unknown" -> UNKNOWN
        "cancelled" -> "やめました"
        "expired" -> "期限が切れました（送っていません）"
        else -> "もう送れません"
    }

    const val UNKNOWN = "送れたか分かりません。Gmail の送信済みを見てください"

    // What POST and DELETE answered.
    fun outcome(outcome: String) = when (outcome) {
        "sent" -> "送りました"
        "failed" -> "送れませんでした"
        "unknown", "was_unknown" -> UNKNOWN
        "cancelled" -> "やめました（送っていません）"
        "not_waiting" -> "もう送る前の確認ではありません（送った・やめた・期限切れ）"
        "hash_mismatch" -> "中身が PC のものと合わないので、送っていません"
        "day_limit" -> "今日はもう送れません（1 日の上限）。送っていません"
        "no_send" -> fetchFailed("no_send")
        "bad_request" -> "PC に断られました（形が合いません）。送っていません"
        "none" -> fetchFailed("none")
        "removed" -> fetchFailed("removed")
        "unlinked" -> fetchFailed("unlinked")
        else -> "PC から答えがありません。もう一度押すと、同じ頼みとして送り直します"
    }

    // Answers after which nothing more can be done here.
    fun final(outcome: String) = outcome != "lost"
}

// The PC's side of the confirm screen. Only this class addresses /v1/sends with POST or
// DELETE, and only it sets X-Shino-Surface (SendsTest.kt checks the sources). The mini-apps'
// door (AppDoor) and the page's own requests never reach here. Plain and blocking: called
// off the main thread.
class SendDoor(client: OkHttpClient, private val link: () -> Link?) {
    private val client = client.newBuilder().callTimeout(CALL_TIMEOUT_S, TimeUnit.SECONDS).build()

    sealed interface Fetched {
        data class Ok(val canonical: String, val hash: String, val state: String) : Fetched

        // 'no_send', 'none' (an older PC), 'removed', 'unlinked', 'lost'.
        data class No(val why: String) : Fetched
    }

    fun get(id: String): Fetched {
        val (code, body) = call(id, "GET", null) ?: return Fetched.No(if (SendRules.ID.matches(id)) "unlinked" else "no_send")
        return readFetched(code, body)
    }

    // One of the outcomes of readSent. requestId: the same for every try of one screen.
    fun send(id: String, hash: String, requestId: String): String {
        val body = JSONObject().put("hash", hash).put("requestId", requestId).toString()
        val (code, text) = call(id, "POST", body) ?: return if (SendRules.ID.matches(id)) "unlinked" else "no_send"
        return readSent(code, text)
    }

    fun cancel(id: String): String {
        val (code, text) = call(id, "DELETE", null) ?: return if (SendRules.ID.matches(id)) "unlinked" else "no_send"
        return readCancelled(code, text)
    }

    // null: not asked (no link, or an id that is not one). A lost request is code 499.
    private fun call(id: String, method: String, json: String?): Pair<Int, String>? {
        if (!SendRules.ID.matches(id)) return null
        val at = link() ?: return null
        val request = Request.Builder()
            .url("${at.base}$PATH/$id")
            .header("Authorization", "Bearer ${at.token}")
            .apply {
                // The PC takes a send only with this: the confirm screen's mark. It can be
                // forged; what keeps the mini-apps away is that they have no way here at all.
                if (method == "POST") header(SURFACE, CONFIRM)
            }
            .method(method, json?.toRequestBody(JSON))
            .build()
        return try {
            client.newCall(request).execute().use { res -> res.code to (res.body?.string().orEmpty()) }
        } catch (e: IOException) {
            LOST to ""
        }
    }

    companion object {
        const val PATH = "/v1/sends"
        const val SURFACE = "X-Shino-Surface"
        const val CONFIRM = "confirm"
        const val CALL_TIMEOUT_S = 30L
        private const val LOST = 499
        private val JSON = "application/json".toMediaType()

        private fun objectOf(body: String): JSONObject = try {
            JSONObject(body)
        } catch (e: JSONException) {
            JSONObject()
        }

        // The PC's own words for what it did not do (a tunnel's 404 has none).
        private fun refusal(code: Int, o: JSONObject): String {
            val error = o.optString("error")
            val why = o.optString("why").ifEmpty { error }
            return when {
                code == 401 && error == "unauthorized" -> "removed"
                code == 404 && error == "no_route" -> "none"
                code == 404 && error.isNotEmpty() -> "no_send"
                code == 409 && why == "unknown" -> "was_unknown"
                code == 409 && why.isNotEmpty() -> "not_waiting"
                code == 412 -> "hash_mismatch"
                code == 429 -> "day_limit"
                code == 400 -> "bad_request"
                else -> "lost"
            }
        }

        fun readFetched(code: Int, body: String): Fetched {
            val o = objectOf(body)
            if (code != 200) {
                return when (val why = refusal(code, o)) {
                    "removed", "none", "no_send" -> Fetched.No(why)
                    else -> Fetched.No("lost")
                }
            }
            val canonical = o.opt("canonical") as? String ?: return Fetched.No("lost")
            val hash = o.opt("hash") as? String ?: return Fetched.No("lost")
            return Fetched.Ok(canonical, hash, o.optString("state", "waiting"))
        }

        // 'sent', 'failed', 'unknown' (the PC's answer), or what refusal says.
        fun readSent(code: Int, body: String): String {
            val o = objectOf(body)
            if (code == 200) return o.optString("state").takeIf { it in setOf("sent", "failed", "unknown") } ?: "lost"
            return refusal(code, o)
        }

        // 'cancelled', or what refusal says.
        fun readCancelled(code: Int, body: String): String {
            val o = objectOf(body)
            if (code == 200) return if (o.optString("state") == "cancelled") "cancelled" else "lost"
            return refusal(code, o)
        }
    }
}

// 「送る」 opens WAIT_MS after the mail is shown, and not before it is shown at all.
class ConfirmGate(private val waitMs: Long = SendRules.WAIT_MS) {
    private var shownAt: Long? = null

    fun shown(now: Long) {
        shownAt = now
    }

    fun open(now: Long): Boolean = shownAt?.let { now - it >= waitMs } ?: false
}
