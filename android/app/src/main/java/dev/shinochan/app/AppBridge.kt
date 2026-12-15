package dev.shinochan.app

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// The mini-apps' rules, apart from Android (AppBridgeTest.kt): what the shell
// (assets/app-shell.html) may say over its port, the saved values and their limits, the
// batches they go to the PC in, and when an app's words may go to her
// (docs/connection.md, 「道具」). The same limits as src/door/client.ts and the shell.
object AppRules {
    const val MESSAGE_MAX = 65_536
    const val VALUE_MAX = 16_384
    const val KEYS_MAX = 64
    const val APP_MAX = 262_144
    const val PUT_MAX = 32_768
    const val TEXT_MAX = 200
    const val DATA_MAX = 3_000
    const val NAME_MAX = 40
    const val HTML_MAX = 65_536

    // Sending: a touch on the app this recently, once in so long per app, so many an hour.
    const val TOUCH_MS = 5_000L
    const val PER_APP_MS = 10_000L
    const val HOUR_MS = 3_600_000L
    const val PER_HOUR = 20

    // Saved values wait this long for others to go with them.
    const val BATCH_MS = 500L

    val KEY = Regex("^[A-Za-z0-9_.-]{1,64}$")
    val APP_ID = Regex("^a_[0-9a-z]{8}$")

    private val BIDI = Regex("[\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]")
    private val CONTROL = Regex("[\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029]")
    private val SPACE = Regex("\\s+")

    // Marks the PC reads as its own: [道具の操作] and the like, [[ui]], [[…]].
    private val MARKS = Regex("\\[[^\\[\\]]*操作\\]|\\[\\[[^\\[\\]]*\\]\\]")

    // One line: no direction marks, controls as spaces, spaces as one, cut at max UTF-16
    // units without half a pair (as oneLine in src/door/client.ts).
    fun oneLine(text: String, max: Int): String {
        val flat = text.replace(BIDI, "").replace(CONTROL, " ").replace(SPACE, " ").trim()
        if (flat.length <= max) return flat
        val end = if (Character.isHighSurrogate(flat[max - 1])) max - 1 else max
        return flat.substring(0, end).trim()
    }

    // An app's words for her: one line, without the PC's marks.
    fun appText(text: String): String {
        var t = oneLine(text, Int.MAX_VALUE)
        while (true) {
            val next = t.replace(MARKS, " ")
            if (next == t) break
            t = next
        }
        return oneLine(t, TEXT_MAX)
    }

    fun utf8(s: String) = s.toByteArray(Charsets.UTF_8).size

    // A JSON value as its text ([…] put round it and taken off: org.json writes any value so).
    fun jsonText(value: Any?): String {
        val s = JSONArray().put(value ?: JSONObject.NULL).toString()
        return s.substring(1, s.length - 1)
    }
}

// What the shell says to the host.
sealed interface FromShell {
    // Saved values (null takes one away), answered with id.
    data class Kv(val id: Int, val set: Map<String, String?>) : FromShell

    data class Send(val id: Int, val text: String, val data: String?) : FromShell

    data object Close : FromShell

    companion object {
        // Anything else, or too long, is dropped.
        fun read(message: String?): FromShell? {
            if (message == null || message.length > AppRules.MESSAGE_MAX) return null
            val o = try {
                JSONObject(message)
            } catch (e: JSONException) {
                return null
            }
            return when (o.optString("t")) {
                "close" -> Close
                "kv" -> {
                    val id = idOf(o) ?: return null
                    val set = o.optJSONObject("set") ?: return null
                    val out = LinkedHashMap<String, String?>()
                    for (key in set.keys()) {
                        if (!AppRules.KEY.matches(key)) return null
                        val v = set.get(key)
                        out[key] = if (v == JSONObject.NULL) null else AppRules.jsonText(v)
                    }
                    if (out.isEmpty()) null else Kv(id, out)
                }
                "send" -> {
                    val id = idOf(o) ?: return null
                    val text = o.opt("text") as? String ?: return null
                    val data = if (o.has("data")) AppRules.jsonText(o.get("data")) else null
                    Send(id, text, data)
                }
                else -> null
            }
        }

        private fun idOf(o: JSONObject): Int? {
            val v = o.opt("id") as? Number ?: return null
            val n = v.toDouble()
            return if (n >= 1 && n <= Int.MAX_VALUE && n == Math.floor(n)) n.toInt() else null
        }
    }
}

// What the host says to the shell.
object ToShell {
    // The first message: the app itself. kv as the PC gave it.
    fun init(app: AppDoc, kv: JSONObject, theme: String): String = JSONObject()
        .put("t", "init")
        .put("html", app.html)
        .put("kv", kv)
        .put("theme", if (theme == "dark") "dark" else "light")
        .put("appId", app.id)
        .put("version", app.version)
        .put("name", app.name)
        .toString()

    fun re(id: Int, ok: Boolean, v: String? = null): String = JSONObject()
        .put("t", "re")
        .put("id", id)
        .put("ok", ok)
        .apply { if (v != null) put("v", v) }
        .toString()
}

// An app as the PC gives it (GET /v1/apps/{id}).
data class AppDoc(val id: String, val name: String, val version: Int, val html: String) {
    companion object {
        fun read(body: String, asked: String): AppDoc? = try {
            val o = JSONObject(body)
            val id = o.getString("id")
            val version = o.getInt("version")
            val html = o.getString("html")
            val name = AppRules.oneLine(o.getString("name"), AppRules.NAME_MAX)
            if (id != asked || version < 1 || name.isEmpty() || AppRules.utf8(html) > AppRules.HTML_MAX) null
            else AppDoc(id, name, version, html)
        } catch (e: JSONException) {
            null
        }
    }
}

// The saved values of the app that is open, as JSON text: the host's own count of the limits
// (the shell's may be bypassed by the app).
class KvCopy(initial: JSONObject) {
    private val values = LinkedHashMap<String, String>()

    init {
        for (key in initial.keys()) {
            val v = initial.get(key)
            if (AppRules.KEY.matches(key) && v != JSONObject.NULL) values[key] = AppRules.jsonText(v)
        }
    }

    private fun weight(key: String, value: String) = key.length + AppRules.utf8(value)

    val total get() = values.entries.sumOf { weight(it.key, it.value) }

    // All of them, or none: null when written, else 'too_large'.
    fun write(set: Map<String, String?>): String? {
        val next = LinkedHashMap(values)
        for ((key, value) in set) {
            if (value == null) next.remove(key)
            else {
                if (AppRules.utf8(value) > AppRules.VALUE_MAX) return "too_large"
                next[key] = value
            }
        }
        if (next.size > AppRules.KEYS_MAX) return "too_large"
        if (next.entries.sumOf { weight(it.key, it.value) } > AppRules.APP_MAX) return "too_large"
        values.clear()
        values.putAll(next)
        return null
    }

    fun get(key: String): String? = values[key]

    // As the shell gets them: each value as JSON.
    fun snapshot(): Map<String, Any> = values.mapValues { org.json.JSONTokener(it.value).nextValue() }
}

// Saved values waiting to go to the PC: the latest of each key, and the shell's ids that
// are answered when they are there.
class KvBatch {
    private val pending = LinkedHashMap<String, String?>()
    private val ids = mutableListOf<Int>()

    val isEmpty get() = pending.isEmpty() && ids.isEmpty()

    fun add(id: Int, set: Map<String, String?>) {
        for ((k, v) in set) {
            pending.remove(k)
            pending[k] = v
        }
        ids += id
    }

    // The bodies of PUT /v1/apps/{id}/kv, each within PUT_MAX bytes, and the ids they answer.
    fun take(): Pair<List<String>, List<Int>> {
        val bodies = mutableListOf<String>()
        var part = StringBuilder()
        var size = 0
        val head = """{"set":{"""
        val tail = "}}"
        for ((k, v) in pending) {
            val entry = JSONObject.quote(k) + ":" + (v ?: "null")
            val more = AppRules.utf8(entry) + if (part.isEmpty()) 0 else 1
            if (part.isNotEmpty() && head.length + size + more + tail.length > AppRules.PUT_MAX) {
                bodies += head + part + tail
                part = StringBuilder()
                size = 0
            }
            if (part.isNotEmpty()) {
                part.append(',')
                size += 1
            }
            part.append(entry)
            size += AppRules.utf8(entry)
        }
        if (part.isNotEmpty()) bodies += head + part + tail
        val answered = ids.toList()
        pending.clear()
        ids.clear()
        return bodies to answered
    }
}

// Whether an app's words may go to her now: a touch on it within TOUCH_MS (the host's own
// record, which the page cannot make), once in PER_APP_MS per app, PER_HOUR an hour in all,
// and one at a time. Counted when she takes them. In memory: a new start of the app begins
// again (the PC has its own limits).
class SendGate {
    private val lastOf = HashMap<String, Long>()
    private val hour = ArrayDeque<Long>()
    private var going: String? = null

    // null: it may go (and is going); else why not.
    fun check(appId: String, now: Long, touched: Long?): String? {
        if (touched == null || now - touched > AppRules.TOUCH_MS || now < touched) return "no_touch"
        if (going != null) return "busy"
        val last = lastOf[appId]
        if (last != null && now - last < AppRules.PER_APP_MS) return "limit"
        while (hour.isNotEmpty() && now - hour.first() >= AppRules.HOUR_MS) hour.removeFirst()
        if (hour.size >= AppRules.PER_HOUR) return "limit"
        going = appId
        return null
    }

    // Her answer: taken ('ok') counts.
    fun done(appId: String, now: Long, taken: Boolean) {
        if (going == appId) going = null
        if (!taken) return
        lastOf[appId] = now
        hour.addLast(now)
    }

    companion object {
        // One for the whole app, as the hour is.
        val shared = SendGate()
    }
}
