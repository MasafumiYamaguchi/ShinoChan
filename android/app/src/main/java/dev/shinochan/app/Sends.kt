package dev.shinochan.app

import java.io.IOException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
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

    // The states the PC gives (sending: it took the POST and is sending now).
    val STATES = setOf("waiting", "sending", "sent", "failed", "unknown", "cancelled", "expired")

    // Characters that change how a line reads without being seen: controls (Cc), format
    // characters (Cf: direction marks, zero-width ones), line and paragraph separators (Zl,
    // Zp). The PC refuses them in the addresses, names and subject, all but the emoji joiner
    // U+200D in the subject; the phone does not show a mail that has them anyway. The body is
    // the PC's to send as it is.
    private const val ZWJ = 0x200D
    private val UNSEEN = setOf(
        Character.CONTROL.toInt(),
        Character.FORMAT.toInt(),
        Character.SURROGATE.toInt(),
        Character.LINE_SEPARATOR.toInt(),
        Character.PARAGRAPH_SEPARATOR.toInt(),
    )

    fun hidden(text: String, subject: Boolean = false): Boolean = text.codePoints().anyMatch {
        Character.getType(it) in UNSEEN && !(subject && it == ZWJ)
    }

    // An address as the PC writes it: a plain addr-spec in ASCII (an international domain in
    // punycode), a dot-atom before the one @ and host names after it. Nothing quoted, no
    // comments, no , ; < > " ( ): what the screen shows is exactly where the mail goes.
    private const val ATEXT = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+"
    private const val LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    private val ADDRESS = Regex("^$ATEXT(?:\\.$ATEXT)*@(?:$LABEL\\.)+$LABEL$")

    fun addressOk(address: String): Boolean =
        address.length <= 254 && address.substringBefore('@').length <= 64 && ADDRESS.matches(address)

    // A name beside an address must not look like one (nor in full width).
    private const val LOOKS_LIKE_ADDRESS = "<>@\uFF1C\uFF1E\uFF20\uFE6B"

    fun nameOk(name: String): Boolean = !hidden(name) && name.none { it in LOOKS_LIKE_ADDRESS }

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
        val subject = o.opt("subject") as? String ?: return null
        val body = o.opt("body") as? String ?: return null
        val htmlDropped = o.opt("htmlDropped") as? Boolean ?: return null
        // The mail it answers, when the PC says (agreed with the PC: {subject, from}).
        val replyOf = if (absent(o, "replyOf")) null else replyOf(o.opt("replyOf") as? JSONObject ?: return null) ?: return null
        val view = SendView(
            to = addresses(o.opt("to")) ?: return null,
            cc = addresses(o.opt("cc")) ?: return null,
            bcc = addresses(o.opt("bcc")) ?: return null,
            subject = subject,
            body = body,
            // A reply only with the mail it answers: Gmail gives every draft a threadId, so
            // one alone is a new mail (the PC's table, phone-trust-v1.json `when.reply`).
            reply = text(o, "inReplyTo") != null,
            replyOf = replyOf,
            htmlDropped = htmlDropped,
        )
        // To may be empty when Cc or Bcc is not (the PC's canonicalOf allows it).
        val somebody = view.to.isNotEmpty() || view.cc.isNotEmpty() || view.bcc.isNotEmpty()
        view.takeIf { somebody && !hidden(it.subject, subject = true) }
    } catch (e: JSONException) {
        null
    }

    // Android's org.json gives "null" for a JSON null through optString: never used here.
    private fun absent(o: JSONObject, key: String) = !o.has(key) || o.isNull(key)

    private fun text(o: JSONObject, key: String): String? =
        if (absent(o, key)) null else (o.opt(key) as? String)?.ifEmpty { null }

    private fun replyOf(o: JSONObject): String? {
        val subject = o.opt("subject") as? String ?: return null
        val from = o.opt("from") as? String ?: return null
        if (hidden(subject, subject = true) || hidden(from)) return null
        return "返信: ${subject.ifEmpty { SendWords.NO_SUBJECT }}（$from）"
    }

    private fun addresses(list: Any?): List<Address>? {
        if (list !is JSONArray) return null
        val out = mutableListOf<Address>()
        for (i in 0 until list.length()) {
            val a = list.opt(i) as? JSONObject ?: return null
            val name = when (val n = a.opt("name")) {
                null, JSONObject.NULL -> ""
                is String -> n
                else -> return null
            }
            val address = a.opt("address") as? String ?: return null
            if (!addressOk(address) || !nameOk(name)) return null
            out += Address(name, address)
        }
        return out
    }
}

// One requestId per mail for as long as the app runs: the notification's screen and the
// list's are the same request to the PC.
object SendRequests {
    private val ids = ConcurrentHashMap<String, String>()

    fun of(sendId: String, saved: String? = null): String =
        ids.computeIfAbsent(sendId) { saved ?: UUID.randomUUID().toString() }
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
    // 「返信: <subject>（<from>）」, when the PC says which mail it answers.
    val replyOf: String?,
    val htmlDropped: Boolean,
)

// The words of the confirm screen.
object SendWords {
    const val TITLE = "送る前の確認"
    const val LOADING = "読み込み中…"
    const val SEND = "送信"
    const val CANCEL = "キャンセル"
    const val CLOSE = "閉じる"
    const val AGAIN = "再送信"
    const val CANCEL_AGAIN = "キャンセルを再試行"
    const val SENDING_NOW = "送信中"
    const val SENDING_LOST = "送信処理中に応答が途絶えました。結果は一覧で確認してください"
    const val OBSCURED = "他のアプリのウィンドウが重なっているため操作できません"
    const val SENDING = "送信中…"
    const val CANCELLING = "キャンセル中…"
    const val REPLY = "返信です（元のメールと同じスレッドに入ります）"
    const val HTML_DROPPED = "HTML の書式は削除して送信します"
    const val MISMATCH = "ハッシュが一致しないため表示しません（SHA-256 不一致）"
    const val UNREADABLE = "内容の形式エラーのため表示しません"
    const val NO_SUBJECT = "（件名なし）"
    const val NO_TO = "（なし）"

    // The trust screen's state line while the mail waits: a warning, as it can be sent.
    const val WAITING = "未送信です。「送信」を押すまで送信されません"

    // lost: what the request came to (SendDoor.lostDetail).
    private fun lost(detail: String) = "通信エラー: ${detail.ifEmpty { "応答がありません" }}"

    // What GET /v1/sends/{id} could not give.
    fun fetchFailed(why: String, detail: String = "") = when (why) {
        "no_send" -> "送信確認が見つかりません（HTTP 404 no_send。期限切れまたは PC の再起動）"
        "none" -> "PC 側で送信前の確認が無効です（HTTP 404 no_route）"
        "removed" -> "この端末の登録が PC にありません（HTTP 401 unauthorized）"
        "unlinked" -> "未接続です"
        else -> lost(detail)
    }

    // The state of a send that is not waiting any more (GET gives it).
    fun stateOf(state: String) = when (state) {
        "waiting" -> null
        "sending" -> SENDING_NOW
        "sent" -> "送信しました"
        "failed" -> FAILED
        "unknown" -> UNKNOWN
        "cancelled" -> "キャンセルしました"
        "expired" -> "期限切れのため送信していません（state: expired）"
        else -> "送信できない状態です（state: $state）"
    }

    const val FAILED = "送信に失敗しました（state: failed）"
    const val UNKNOWN = "送信結果が不明です（state: unknown）。Gmail の送信済みを確認してください"

    // What POST and DELETE answered.
    fun outcome(outcome: String, detail: String = "") = when (outcome) {
        "sent" -> "送信しました"
        "failed" -> FAILED
        "unknown" -> UNKNOWN
        "was_unknown" -> "前回の送信結果が不明のため送信しません（HTTP 409 unknown）"
        "already_sent" -> "同じ内容を送信済みのため送信しません（HTTP 409 already_sent）"
        "starting" -> "PC が起動中のため未送信です（HTTP 503 starting）"
        "cancelled" -> "キャンセルしました（未送信）"
        "not_waiting" -> "確認待ちではありません（HTTP 409 not_waiting。送信済み・キャンセル済み・期限切れ）"
        "hash_mismatch" -> "内容が PC と一致しないため未送信です（HTTP 412）"
        "day_limit" -> "1 日の送信上限に達しました。未送信です（HTTP 429）"
        "no_send" -> fetchFailed("no_send")
        "bad_request" -> "リクエストを拒否されました。未送信です（HTTP 400）"
        "none" -> fetchFailed("none")
        "removed" -> fetchFailed("removed")
        "unlinked" -> fetchFailed("unlinked")
        else -> "${lost(detail)}。送信されたかは不明です（再送信は同じリクエストとして扱われます）"
    }

    // A cancel that got no answer: it may have been done. Never a word of sending again.
    fun cancelLost(detail: String = "") = "${lost(detail)}。キャンセルされたかは不明です"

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

        // 'no_send', 'none' (an older PC), 'removed', 'unlinked', 'lost'; for the trust
        // route also 'no_kind' and 'starting'.
        data class No(val why: String) : Fetched
    }

    // GET /v1/trust/{kind}/{id}: the PC's record for a trust screen (docs/connection.md,
    // 「信頼画面」). at: SystemClock.elapsedRealtime() when the answer came, read by the
    // caller (the time left is counted from there, never by the phone's wall clock).
    data class Trusted(
        val kind: String,
        val id: String,
        val canonical: String,
        val hash: String,
        val state: String,
        // expiresAt - now, both the PC's.
        val leftMs: Long,
        val note: String?,
    ) : Fetched

    // What the last 'lost' was (SendWords says it): the network error, or the status.
    @Volatile var lostDetail = ""
        private set
    private var netError = ""

    private fun noted(code: Int, body: String, why: String): String {
        if (why == "lost") lostDetail = if (code == LOST) netError else lostOf(code, body)
        return why
    }

    fun get(id: String): Fetched {
        val (code, body) = call(id, "GET", null) ?: return Fetched.No(if (SendRules.ID.matches(id)) "unlinked" else "no_send")
        return readFetched(code, body).also { if (it is Fetched.No) noted(code, body, it.why) }
    }

    // A trust screen's record (GET only: the trust route takes nothing else).
    fun trust(kind: String, id: String): Fetched {
        if (!TrustRules.KIND.matches(kind) || !SendRules.ID.matches(id)) return Fetched.No("no_send")
        val (code, body) = at("${TrustRules.PATH}/$kind/$id", "GET", null) ?: return Fetched.No("unlinked")
        return readTrusted(kind, id, code, body).also { if (it is Fetched.No) noted(code, body, it.why) }
    }

    // One of the outcomes of readSent. requestId: the same for every try of one screen.
    fun send(id: String, hash: String, requestId: String): String {
        val body = JSONObject().put("hash", hash).put("requestId", requestId).toString()
        val (code, text) = call(id, "POST", body) ?: return if (SendRules.ID.matches(id)) "unlinked" else "no_send"
        return noted(code, text, readSent(code, text))
    }

    fun cancel(id: String): String {
        val (code, text) = call(id, "DELETE", null) ?: return if (SendRules.ID.matches(id)) "unlinked" else "no_send"
        return noted(code, text, readCancelled(code, text))
    }

    // The answer to a call the PC holds (S1-PHONE-AGENT §4.4): POST /v1/approvals/{id}
    // {answer, hash}. One of the outcomes of readApproved. The same answer again is the same
    // to the PC (it gives the turn of the first).
    fun approve(id: String, hash: String, answer: String): String {
        if (!SendRules.ID.matches(id) || answer !in setOf("yes", "no")) return "bad_request"
        val body = JSONObject().put("answer", answer).put("hash", hash).toString()
        val (code, text) = at("$APPROVALS/$id", "POST", body) ?: return "unlinked"
        return noted(code, text, readApproved(code, text))
    }

    // The press of 「取り消す」 / 「戻す」 on one of the PC's undo records (R3, docs/connection.md
    // 「取り消し」): POST /v1/undos/{id} with {} and the confirm mark. The PC's status and body
    // come back as they are, for the page to read (src/door/client.ts readUndoAnswer); code 499
    // is no answer, its body the network error. The same press again is the same to the PC.
    fun undo(id: String): Pair<Int, String> {
        if (!TURN.matches(id)) return 400 to """{"error":"bad_request"}"""
        val (code, text) = at("$UNDOS/$id", "POST", "{}") ?: return LOST to "unlinked"
        return code to if (code == LOST) netError else text
    }

    // The press of 「今日は続ける」 (R4, docs/connection.md 「費用と暴走止め」):
    // POST /v1/usage/continue-today with {"requestId"} and the confirm mark. The PC's status and
    // body come back as they are, for the page to read (src/door/client.ts readCostAnswer); code
    // 499 is no answer, its body the network error. The requestId is the page's, the same for
    // every try of one press: the PC raises the line once for it.
    fun continueToday(requestId: String): Pair<Int, String> {
        if (!TURN.matches(requestId)) return 400 to """{"error":"bad_request"}"""
        val body = JSONObject().put("requestId", requestId).toString()
        val (code, text) = at(CONTINUE_TODAY, "POST", body) ?: return LOST to "unlinked"
        return code to if (code == LOST) netError else text
    }

    // The answer to one held approval (R6, docs/connection.md 「承認待ち」): POST /v1/holds/{id}
    // with {answer, hash} and the confirm mark. The hash is the page's, computed from what it
    // shows; the PC refuses (412) one that does not match. The PC's status and body come back
    // as they are (src/door/client.ts readHoldAnswer); code 499 is no answer, its body the
    // network error. The same answer again is the same to the PC.
    fun hold(id: String, answer: String, hash: String): Pair<Int, String> {
        if (!TURN.matches(id) || answer !in ANSWERS || !HASH.matches(hash))
            return 400 to """{"error":"bad_request"}"""
        val body = JSONObject().put("answer", answer).put("hash", hash).toString()
        val (code, text) = at("$HOLDS/$id", "POST", body) ?: return LOST to "unlinked"
        return code to if (code == LOST) netError else text
    }

    // 「N件をすべて承認」 / 「すべてやめる」: POST /v1/holds/batch with {answer, items:[{id, hash}]}
    // (1 to 100) and the confirm mark. items is the page's JSON array of {id, hash}.
    fun holdBatch(answer: String, items: String): Pair<Int, String> {
        val list = try {
            JSONArray(items)
        } catch (e: JSONException) {
            return 400 to """{"error":"bad_request"}"""
        }
        val sent = JSONArray()
        for (i in 0 until list.length()) {
            val one = list.optJSONObject(i) ?: return 400 to """{"error":"bad_request"}"""
            val id = one.optString("id")
            val hash = one.optString("hash")
            if (!TURN.matches(id) || !HASH.matches(hash)) return 400 to """{"error":"bad_request"}"""
            sent.put(JSONObject().put("id", id).put("hash", hash))
        }
        if (answer !in ANSWERS || sent.length() < 1 || sent.length() > MAX_BATCH)
            return 400 to """{"error":"bad_request"}"""
        val body = JSONObject().put("answer", answer).put("items", sent).toString()
        val (code, text) = at("$HOLDS/batch", "POST", body) ?: return LOST to "unlinked"
        return code to if (code == LOST) netError else text
    }

    // The press of 「止める」 / 「続ける」 on a job (J1, docs/connection.md 「仕事」):
    // POST /v1/jobs/{id}/stop or /continue with {} and the confirm mark. what is "stop" or
    // "continue". The PC's status and body come back as they are (src/door/client.ts
    // readJobAnswer); code 499 is no answer, its body the network error. The same press again
    // is the same to the PC.
    fun job(id: String, what: String): Pair<Int, String> {
        if (!TURN.matches(id) || what !in JOB_PRESSES) return 400 to """{"error":"bad_request"}"""
        val (code, text) = at("$JOBS/$id/$what", "POST", "{}") ?: return LOST to "unlinked"
        return code to if (code == LOST) netError else text
    }

    // null: not asked (no link, or an id that is not one). A lost request is code 499.
    private fun call(id: String, method: String, json: String?): Pair<Int, String>? {
        if (!SendRules.ID.matches(id)) return null
        return at("$PATH/$id", method, json)
    }

    private fun at(path: String, method: String, json: String?): Pair<Int, String>? {
        val at = link() ?: return null
        val request = Request.Builder()
            .url("${at.base}$path")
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
            netError = NetWords.of(e)
            LOST to ""
        }
    }

    companion object {
        const val PATH = "/v1/sends"
        const val APPROVALS = "/v1/approvals"
        const val UNDOS = "/v1/undos"
        const val HOLDS = "/v1/holds"
        const val JOBS = "/v1/jobs"
        private val JOB_PRESSES = setOf("stop", "continue")
        private const val MAX_BATCH = 100
        private val ANSWERS = setOf("yes", "no")
        private val HASH = Regex("^[0-9a-f]{64}$")
        const val CONTINUE_TODAY = "/v1/usage/continue-today"
        private val TURN = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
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

        // A string the PC wrote, or "" (not Android's "null" for a JSON null).
        private fun str(o: JSONObject, key: String): String = o.opt(key) as? String ?: ""

        // A status that came to 'lost': not the route's own, or a 2xx not in the contract's shape.
        fun lostOf(code: Int, body: String): String =
            if (code in 200..299) "応答の形式エラー（HTTP $code）"
            else "HTTP $code${str(objectOf(body), "error").let { if (it.isEmpty()) "" else " $it" }}"

        // The PC's own words for what it did not do (a tunnel's 404 has none).
        private fun refusal(code: Int, o: JSONObject): String {
            val error = str(o, "error")
            val why = str(o, "why").ifEmpty { error }
            return when {
                code == 401 && error == "unauthorized" -> "removed"
                code == 404 && error == "no_route" -> "none"
                code == 404 && error.isNotEmpty() -> "no_send"
                code == 409 && why == "unknown" -> "was_unknown"
                code == 409 && why == "already_sent" -> "already_sent"
                code == 409 && why.isNotEmpty() -> "not_waiting"
                code == 412 -> "hash_mismatch"
                code == 429 -> "day_limit"
                code == 400 -> "bad_request"
                code == 503 && error == "starting" -> "starting"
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
            // A state not known (or none) is not taken as waiting.
            val state = str(o, "state").takeIf { it in SendRules.STATES } ?: return Fetched.No("lost")
            return Fetched.Ok(canonical, hash, state)
        }

        // GET /v1/trust/{kind}/{id}: the record, when it is of the kind and id asked for and
        // of the wire's shape (phone-trust-v1.json); 404 no_route is an older PC ('none').
        fun readTrusted(kind: String, id: String, code: Int, body: String): Fetched {
            val o = objectOf(body)
            if (code != 200) {
                val error = str(o, "error")
                return Fetched.No(
                    when {
                        code == 401 && error == "unauthorized" -> "removed"
                        code == 404 && error == "no_route" -> "none"
                        code == 404 && error == "no_kind" -> "no_kind"
                        code == 404 && error == "no_send" -> "no_send"
                        // A call the PC held: answered, expired or dropped.
                        code == 410 -> "expired"
                        code == 503 && error == "starting" -> "starting"
                        else -> "lost"
                    },
                )
            }
            val v = o.opt("v")
            if (v !is Int || v != TrustRules.VERSION) return Fetched.No("lost")
            if (str(o, "kind") != kind || str(o, "id") != id) return Fetched.No("lost")
            val canonical = o.opt("canonical") as? String ?: return Fetched.No("lost")
            val hash = o.opt("hash") as? String ?: return Fetched.No("lost")
            val state = str(o, "state").takeIf { it in SendRules.STATES } ?: return Fetched.No("lost")
            val expiresAt = TrustRules.time(str(o, "expiresAt")) ?: return Fetched.No("lost")
            val now = TrustRules.time(str(o, "now")) ?: return Fetched.No("lost")
            val note = when (val n = o.opt("note")) {
                null, JSONObject.NULL -> null
                is String -> n
                else -> return Fetched.No("lost")
            }
            return Trusted(kind, id, canonical, hash, state, expiresAt - now, note)
        }

        // 'approved:<turnId>' / 'declined:<turnId>' (the turn the answer started, for the page
        // to follow), or why not: expired (410), hash_mismatch (412), answering (409 busy: the
        // call is held still), sleeping (423), starting (503), bad_request (400), removed,
        // none (404 no_route: phone.agent off), lost.
        fun readApproved(code: Int, body: String): String {
            val o = objectOf(body)
            val error = str(o, "error")
            return when {
                code == 202 || code == 200 -> {
                    val turn = str(o, "turnId")
                    when {
                        !TURN.matches(turn) -> "lost"
                        str(o, "answer") == "yes" -> "approved:$turn"
                        str(o, "answer") == "no" -> "declined:$turn"
                        else -> "lost"
                    }
                }
                code == 410 -> "expired"
                code == 412 -> "hash_mismatch"
                code == 409 -> "answering"
                code == 423 -> "sleeping"
                code == 503 && error == "starting" -> "starting"
                code == 400 -> "bad_request"
                code == 401 && error == "unauthorized" -> "removed"
                code == 404 && error == "no_route" -> "none"
                else -> "lost"
            }
        }

        // 'sent', 'failed', 'unknown' (the PC's answer), or what refusal says.
        fun readSent(code: Int, body: String): String {
            val o = objectOf(body)
            if (code == 200) return str(o, "state").takeIf { it in setOf("sent", "failed", "unknown") } ?: "lost"
            return refusal(code, o)
        }

        // 'cancelled', or what refusal says.
        fun readCancelled(code: Int, body: String): String {
            val o = objectOf(body)
            if (code == 200) return if (str(o, "state") == "cancelled") "cancelled" else "lost"
            return refusal(code, o)
        }
    }
}

// 「送る」 opens WAIT_MS after the mail is shown (or the screen came back to the front), and
// not before it is shown at all, nor while the screen is not in front.
class ConfirmGate(private val waitMs: Long = SendRules.WAIT_MS) {
    private var shownAt: Long? = null

    fun shown(now: Long) {
        shownAt = now
    }

    fun closed() {
        shownAt = null
    }

    fun open(now: Long): Boolean = shownAt?.let { now - it >= waitMs } ?: false
}
