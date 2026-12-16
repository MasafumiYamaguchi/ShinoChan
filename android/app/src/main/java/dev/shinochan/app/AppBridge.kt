package dev.shinochan.app

import java.math.BigDecimal
import java.math.BigInteger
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

    // The shell's bucket passes at most 100 messages in any second (50 at once, 50 a second:
    // app-shell.html), and 32 more for closing, once; more than this from the shell is not
    // the shell.
    const val FLOOD_PER_S = 150

    val KEY = Regex("^[A-Za-z0-9_.-]{1,64}$")
    val APP_ID = Regex("^a_[0-9a-z]{8}$")

    // A key of the saved values (not __proto__, which a page's object would take as its own).
    fun keyOk(key: String) = KEY.matches(key) && key != "__proto__"

    // What JavaScript's \s and trim() take as white space (Java's \s and trim() take less).
    const val JS_SPACE = "\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF"
    private val SPACES = Regex("[$JS_SPACE]+")
    private val EDGES = Regex("^[$JS_SPACE]+|[$JS_SPACE]+$")
    fun jsTrim(text: String) = text.replace(EDGES, "")

    private val BIDI = Regex("[\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]")
    private val CONTROL = Regex("[\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029]")

    // One line: no direction marks, controls as spaces, spaces as one, cut at max UTF-16
    // units without half a pair (as oneLine in src/door/client.ts, with JavaScript's spaces).
    fun oneLine(text: String, max: Int): String {
        val flat = jsTrim(text.replace(BIDI, "").replace(CONTROL, " ").replace(SPACES, " "))
        if (flat.length <= max) return flat
        val end = if (Character.isHighSurrogate(flat[max - 1])) max - 1 else max
        return jsTrim(flat.substring(0, end))
    }

    // As the PC's appLine (apps-run.ts), the same patterns in the same order (JavaScript's \s
    // as JS_SPACE). The PC does it again and is the real gate.
    private const val S = "[$JS_SPACE]*"
    private val APP_CUT = Regex("[\\u0000-\\u001f\\u007f-\\u009f\\u061c\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff]")
    private val DOUBLE_MARK = Regex("\\[\\[[^\\]]*\\]\\]")
    private val HALF_MARK = Regex("\\[\\[|\\]\\]")
    // [道具の操作], [道具の 操 作 ]
    private val ACT_MARK = Regex("\\[[^\\[\\]]*操${S}作$S\\]")
    // The PC's own notes: [画面から…], [道具を頼んだ], [道具ができた], …
    private val NOTE_MARK = Regex("\\[$S(画${S}面${S}か${S}ら|道${S}具)[^\\[\\]]*\\]")

    // An app's words for her: one line, without the PC's marks, at most TEXT_MAX.
    fun appText(text: String): String {
        val whole = StringBuilder()
        var i = 0
        while (i < text.length) {
            val c = text[i]
            when {
                Character.isHighSurrogate(c) && i + 1 < text.length && Character.isLowSurrogate(text[i + 1]) -> {
                    whole.append(c).append(text[i + 1])
                    i++
                }
                // Half a pair goes.
                Character.isSurrogate(c) -> Unit
                else -> whole.append(c)
            }
            i++
        }
        val t = whole.toString().replace(APP_CUT, " ")
            // A full-width bracket is a bracket: ［道具の操作］ is the mark too.
            .replace('［', '[').replace('］', ']')
            .replace(DOUBLE_MARK, "").replace(HALF_MARK, "").replace(ACT_MARK, "").replace(NOTE_MARK, "")
            .replace(SPACES, " ")
        return oneLine(jsTrim(t), TEXT_MAX)
    }

    fun utf8(s: String) = s.toByteArray(Charsets.UTF_8).size

    // A JSON value as the shell's JSON.stringify writes it, so that sizes are counted alike.
    fun jsonText(value: Any?): String = JsJson.write(value)
}

// JSON as JavaScript's JSON.stringify writes it, for the values org.json reads. Android's
// org.json writes / as \/ and numbers its own way: its text is never what is counted or sent.
object JsJson {
    fun write(value: Any?): String = StringBuilder().also { put(it, value) }.toString()

    private fun put(out: StringBuilder, v: Any?) {
        when (v) {
            null, JSONObject.NULL -> out.append("null")
            is Boolean -> out.append(v)
            is String -> string(out, v)
            is Int, is Long, is Short, is Byte, is BigInteger -> out.append(number(v.toString().toDouble(), v.toString()))
            is Number -> out.append(number(v.toDouble(), null))
            is JSONArray -> {
                out.append('[')
                for (i in 0 until v.length()) {
                    if (i > 0) out.append(',')
                    put(out, v.opt(i))
                }
                out.append(']')
            }
            is JSONObject -> {
                out.append('{')
                var first = true
                for (k in v.keys()) {
                    if (!first) out.append(',')
                    first = false
                    string(out, k)
                    out.append(':')
                    put(out, v.opt(k))
                }
                out.append('}')
            }
            else -> string(out, v.toString())
        }
    }

    fun string(out: StringBuilder, s: String) {
        out.append('"')
        var i = 0
        while (i < s.length) {
            val c = s[i]
            when {
                c == '"' -> out.append("\\\"")
                c == '\\' -> out.append("\\\\")
                c == '\b' -> out.append("\\b")
                c == '\u000C' -> out.append("\\f")
                c == '\n' -> out.append("\\n")
                c == '\r' -> out.append("\\r")
                c == '\t' -> out.append("\\t")
                c < ' ' -> out.append("\\u").append(String.format(java.util.Locale.ROOT, "%04x", c.code))
                Character.isHighSurrogate(c) && i + 1 < s.length && Character.isLowSurrogate(s[i + 1]) -> {
                    out.append(c).append(s[i + 1])
                    i++
                }
                // Half a pair, as well-formed JSON.stringify writes it.
                Character.isSurrogate(c) -> out.append("\\u").append(String.format(java.util.Locale.ROOT, "%04x", c.code))
                else -> out.append(c)
            }
            i++
        }
        out.append('"')
    }

    // A number as JavaScript's Number#toString (NaN and Infinity are null). whole: the exact
    // digits of an integer that was read as one.
    fun number(d: Double, whole: String?): String {
        if (d.isNaN() || d.isInfinite()) return "null"
        if (d == 0.0) return "0"
        if (whole != null && kotlin.math.abs(d) < 1e21 && whole.trimStart('-').length <= 15) {
            return whole.trimStart('+')
        }
        // The shortest digits that read back as d, and where the point goes.
        val bd = BigDecimal(d.toString()).stripTrailingZeros()
        val digits = bd.unscaledValue().abs().toString()
        val k = digits.length
        val n = k - bd.scale()
        val sign = if (d < 0) "-" else ""
        val body = when {
            n in k..21 -> digits + "0".repeat(n - k)
            n in 1..21 -> digits.substring(0, n) + "." + digits.substring(n)
            n in -5..0 -> "0." + "0".repeat(-n) + digits
            else -> {
                val e = n - 1
                digits.substring(0, 1) + (if (k > 1) "." + digits.substring(1) else "") + "e" + (if (e >= 0) "+" else "-") + kotlin.math.abs(e)
            }
        }
        return sign + body
    }
}

// Too many messages from the shell in a second: not the shell's doing.
class Flood(private val perSecond: Int = AppRules.FLOOD_PER_S) {
    private val times = ArrayDeque<Long>()

    // true: over the limit.
    fun hit(now: Long): Boolean {
        while (times.isNotEmpty() && now - times.first() >= 1_000) times.removeFirst()
        times.addLast(now)
        return times.size > perSecond
    }
}

// What the shell says to the host.
sealed interface FromShell {
    // Saved values (null takes one away), answered with id.
    data class Kv(val id: Int, val set: Map<String, String?>) : FromShell

    data class Send(val id: Int, val text: String, val data: String?) : FromShell

    data object Close : FromShell

    // The shell sent what was waiting (asked by ToShell.flush).
    data object Flushed : FromShell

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
                "flushed" -> Flushed
                "kv" -> {
                    val id = idOf(o) ?: return null
                    val set = o.optJSONObject("set") ?: return null
                    val out = LinkedHashMap<String, String?>()
                    for (key in set.keys()) {
                        if (!AppRules.keyOk(key)) return null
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

    // Send the saved values that wait, now: the app is about to close.
    fun flush(): String = JSONObject().put("t", "flush").toString()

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
    // Each value's JSON text, and its weight (the key's length and the text's UTF-8 bytes, as
    // the shell counts): the total is kept as it goes, not counted again each time.
    private val values = LinkedHashMap<String, String>()
    private val weights = HashMap<String, Int>()

    // What the PC has stored, and how often each key was written here: a write the PC did not
    // store is taken back out of the copy (unless the key was written again since), so that
    // the count stays the PC's.
    private val stored = HashMap<String, String>()
    private val writes = HashMap<String, Int>()

    var total = 0
        private set

    init {
        for (key in initial.keys()) {
            val v = initial.get(key)
            if (AppRules.keyOk(key) && v != JSONObject.NULL) put(key, AppRules.jsonText(v), weight(key, AppRules.jsonText(v)))
        }
        stored.putAll(values)
    }

    fun version(key: String) = writes[key] ?: 0

    // The PC stored these.
    fun stored(set: Map<String, String?>) {
        for ((key, value) in set) if (value == null) stored.remove(key) else stored[key] = value
    }

    // The PC did not store these writes (key → its version when they went): back as it has them.
    fun undo(at: Map<String, Int>) {
        for ((key, n) in at) {
            if (version(key) != n) continue
            val was = stored[key]
            if (was == null) {
                values.remove(key)
                total -= weights.remove(key) ?: 0
            } else put(key, was, weight(key, was))
        }
    }

    private fun weight(key: String, value: String) = key.length + AppRules.utf8(value)

    private fun put(key: String, value: String, w: Int) {
        total += w - (weights[key] ?: 0)
        values[key] = value
        weights[key] = w
    }

    // All of them, or none: null when written, else 'too_large'.
    fun write(set: Map<String, String?>): String? {
        var count = values.size
        var sum = total
        val new = HashMap<String, Int>()
        for ((key, value) in set) {
            val old = weights[key]
            if (old != null) {
                count--
                sum -= old
            }
            if (value != null) {
                val bytes = AppRules.utf8(value)
                if (bytes > AppRules.VALUE_MAX) return "too_large"
                val w = key.length + bytes
                new[key] = w
                count++
                sum += w
            }
        }
        if (count > AppRules.KEYS_MAX || sum > AppRules.APP_MAX) return "too_large"
        for ((key, value) in set) {
            writes[key] = version(key) + 1
            if (value == null) {
                values.remove(key)
                total -= weights.remove(key) ?: 0
            } else put(key, value, new.getValue(key))
        }
        return null
    }

    fun get(key: String): String? = values[key]

    // As the shell gets them: each value as JSON.
    fun snapshot(): Map<String, Any> = values.mapValues { org.json.JSONTokener(it.value).nextValue() }
}

// Saved values waiting to go to the PC: the latest of each key, and the shell's ids that
// asked for them (with their keys).
class KvBatch {
    private val pending = LinkedHashMap<String, String?>()
    private val ids = LinkedHashMap<Int, Set<String>>()

    val isEmpty get() = pending.isEmpty() && ids.isEmpty()

    fun add(id: Int, set: Map<String, String?>) {
        for ((k, v) in set) {
            pending.remove(k)
            pending[k] = v
        }
        ids[id] = set.keys.toSet()
    }

    // One body of PUT /v1/apps/{id}/kv and what is in it.
    class Body(val text: String, val set: Map<String, String?>)

    data class Taken(val bodies: List<Body>, val ids: Map<Int, Set<String>>) {
        // Each id's answer when the first `saved` bodies were stored and the next was refused
        // for why: null (stored) when all its keys were in stored bodies, else why.
        fun answers(saved: Int, why: String): Map<Int, String?> {
            val done = bodies.take(saved).flatMap { it.set.keys }.toSet()
            return ids.mapValues { (_, keys) -> if (done.containsAll(keys)) null else why }
        }
    }

    // The bodies, each within PUT_MAX bytes, and the ids they answer.
    fun take(): Taken {
        val bodies = mutableListOf<Body>()
        var part = StringBuilder()
        var set = LinkedHashMap<String, String?>()
        var size = 0
        val head = """{"set":{"""
        val tail = "}}"
        for ((k, v) in pending) {
            val entry = JsJson.write(k) + ":" + (v ?: "null")
            val more = AppRules.utf8(entry) + if (part.isEmpty()) 0 else 1
            if (part.isNotEmpty() && head.length + size + more + tail.length > AppRules.PUT_MAX) {
                bodies += Body(head + part + tail, set)
                part = StringBuilder()
                set = LinkedHashMap()
                size = 0
            }
            if (part.isNotEmpty()) {
                part.append(',')
                size += 1
            }
            part.append(entry)
            set[k] = v
            size += AppRules.utf8(entry)
        }
        if (part.isNotEmpty()) bodies += Body(head + part + tail, set)
        val answered = LinkedHashMap(ids)
        pending.clear()
        ids.clear()
        return Taken(bodies, answered)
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

    // Her answer: taken counts (and so does one never answered, or cut off by closing: it
    // may have gone).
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
