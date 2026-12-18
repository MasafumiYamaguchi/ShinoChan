package dev.shinochan.app

import java.text.Normalizer
import java.time.Instant
import java.time.format.DateTimeParseException
import java.util.Locale
import java.util.UUID
import kotlin.math.ceil

// The trust screen (docs/connection.md, 「信頼画面」): the confirm of a mail, or of a call the PC
// holds (approve, S1-PHONE-AGENT §4.4), drawn by the page at /confirm/{kind}/{id}, with values that only come from here. The host reads the PC's record
// itself (SendDoor.trust), checks its hash, and gives the page a table of slots that nothing
// else on the page can write. Its rules, apart from Android, are tested against the PC's
// fixture (src/__tests__/fixtures/phone-trust-v1.json) in TrustTest.kt; TrustHost.kt is the
// part with Android.

object TrustRules {
    const val PATH = "/v1/trust"
    const val VERSION = 1
    val KIND = Regex("^[a-z]{1,16}$")
    val KINDS = setOf("send", "approve")

    // The kinds this host draws, as the page asks for them (ShinoTrust.kinds): the page tells the
    // PC can.approve only when the host it runs on says approve here - a page newer than its
    // host does not claim a screen the host cannot show.
    fun kindsWire(): String = KINDS.sorted().joinToString(",")

    // An ISO time of the PC's, in ms; null when it is not one.
    fun time(text: String): Long? = try {
        Instant.parse(text).toEpochMilli()
    } catch (e: DateTimeParseException) {
        null
    }
}

// The kind table: the slots in order with their headings and when each is shown, the two
// actions' labels, tones and places. The order, headings and conditions are the PC's
// (TRUST_TABLE); the words of the labels and states are this app's (standard labels, causes
// named), see SendWords.
object TrustTable {
    data class Slot(val slot: String, val heading: String, val `when`: String, val frame: String? = null)
    // again: its words once an act of it got no answer (the same request again).
    data class Action(val action: String, val label: String, val again: String, val tone: String, val place: String)

    const val TITLE = "送る前の確認"

    val SEND_SLOTS = listOf(
        Slot("send.replyOf", "返信元", "replyOf"),
        Slot("send.reply", "返信", "reply"),
        Slot("send.to", "宛先", "always"),
        Slot("send.cc", "Cc", "cc"),
        Slot("send.bcc", "Bcc", "bcc"),
        Slot("send.subject", "件名", "always"),
        Slot("send.body", "本文", "always", frame = "scroll"),
        Slot("send.htmlDropped", "HTML", "htmlDropped"),
        Slot("send.expiresAt", "期限", "waiting"),
        Slot("send.state", "状態", "always"),
    )

    val SEND_ACTIONS = listOf(
        Action("send.cancel", SendWords.CANCEL, SendWords.CANCEL_AGAIN, "plain", "start"),
        Action("send.confirm", SendWords.SEND, SendWords.AGAIN, "strong", "end"),
    )

    const val APPROVE_TITLE = "実行前の確認"

    val APPROVE_SLOTS = listOf(
        Slot("approve.title", "操作", "always"),
        Slot("approve.lines", "内容", "always", frame = "scroll"),
        Slot("approve.expiresAt", "期限", "waiting"),
        Slot("approve.state", "状態", "always"),
    )

    val APPROVE_ACTIONS = listOf(
        Action("approve.cancel", SendWords.CANCEL, SendWords.CANCEL_AGAIN, "plain", "start"),
        Action("approve.yes", ApproveRules.YES, ApproveRules.YES_AGAIN, "strong", "end"),
    )

    // The actions are there only in this state.
    const val ACTIONS_WHILE = "waiting"
}

// A call the PC holds until it is confirmed here (S1-PHONE-AGENT §4.4): what the PC made from
// the held call itself (the tool, a title, its lines), never her words about it.
data class ApproveView(val tool: String, val title: String, val lines: List<String>)

object ApproveRules {
    const val YES = "実行"
    const val YES_AGAIN = "実行を再試行"
    const val WAITING = "未実行です。「実行」を押すまで実行されません"
    const val NO_LINES = "（なし）"
    private val TOOL = Regex("^[a-z_]{1,64}$")
    private val KEYS = setOf("kind", "tool", "title", "lines")

    fun stateOf(state: String) = if (state == "waiting") WAITING else "実行できない状態です（state: $state）"

    // A line may break into paragraphs (the page closes each); nothing else unseen.
    private fun shown(text: String) = !SendRules.hidden(text.replace('\n', ' '))

    // What the screen shows, read from the canonical string after its hash matched: exactly the
    // PC's keys (the bytes are the PC's: the hash says so); null when it is not one (then nothing
    // is shown).
    fun read(canonical: String): ApproveView? = try {
        val o = org.json.JSONObject(canonical)
        val keys = o.keys().asSequence().toSet()
        if (keys != KEYS || o.opt("kind") != "approve") {
            null
        } else {
            val tool = o.opt("tool") as? String
            val title = o.opt("title") as? String
            val list = o.opt("lines") as? org.json.JSONArray
            val lines = list?.let { l -> (0 until l.length()).map { l.opt(it) as? String } }
            if (tool == null || !TOOL.matches(tool) || title == null || title.isEmpty() || SendRules.hidden(title) ||
                lines == null || lines.any { it == null || !shown(it) }
            ) {
                null
            } else {
                ApproveView(tool, title, lines.filterNotNull())
            }
        }
    } catch (e: org.json.JSONException) {
        null
    }
}

// One slot as the page draws it: each line one value (a recipient, the subject, the body).
data class TrustSlot(val slot: String, val heading: String, val lines: List<String>, val frame: String? = null)

object TrustSlots {
    // 「あと N 分」: whole minutes, rounded up, never below 0.
    fun minutesLeft(leftMs: Long): Long = ceil(leftMs / 60_000.0).toLong().coerceAtLeast(0)

    fun stateLine(state: String): String =
        SendWords.stateOf(state) ?: SendWords.WAITING

    // The send kind's slots, in the table's order, for a mail whose hash matched. leftMs: the
    // PC's expiresAt - now, less the time since its answer came.
    fun send(mail: SendView, state: String, leftMs: Long): List<TrustSlot> {
        val on = mapOf(
            "always" to true,
            "replyOf" to (mail.replyOf != null),
            "reply" to mail.reply,
            "cc" to mail.cc.isNotEmpty(),
            "bcc" to mail.bcc.isNotEmpty(),
            "htmlDropped" to mail.htmlDropped,
            "waiting" to (state == "waiting"),
        )
        fun lines(slot: String): List<String> = when (slot) {
            "send.replyOf" -> listOf(mail.replyOf!!)
            "send.reply" -> listOf(SendWords.REPLY)
            "send.to" -> mail.to.map { it.shown() }.ifEmpty { listOf(SendWords.NO_TO) }
            "send.cc" -> mail.cc.map { it.shown() }
            "send.bcc" -> mail.bcc.map { it.shown() }
            "send.subject" -> listOf(mail.subject.ifEmpty { SendWords.NO_SUBJECT })
            "send.body" -> listOf(mail.body)
            "send.htmlDropped" -> listOf(SendWords.HTML_DROPPED)
            "send.expiresAt" -> listOf("あと ${minutesLeft(leftMs)} 分")
            "send.state" -> listOf(stateLine(state))
            else -> emptyList()
        }
        return TrustTable.SEND_SLOTS.filter { on[it.`when`] == true }.map { TrustSlot(it.slot, it.heading, lines(it.slot), it.frame) }
    }

    // The approve kind's slots, in the table's order (the PC's approveSlots).
    fun approve(card: ApproveView, state: String, leftMs: Long): List<TrustSlot> {
        val on = mapOf("always" to true, "waiting" to (state == "waiting"))
        fun lines(slot: String): List<String> = when (slot) {
            "approve.title" -> listOf(card.title)
            "approve.lines" -> card.lines.ifEmpty { listOf(ApproveRules.NO_LINES) }
            "approve.expiresAt" -> listOf("あと ${minutesLeft(leftMs)} 分")
            "approve.state" -> listOf(ApproveRules.stateOf(state))
            else -> emptyList()
        }
        return TrustTable.APPROVE_SLOTS.filter { on[it.`when`] == true }.map { TrustSlot(it.slot, it.heading, lines(it.slot), it.frame) }
    }
}

// The clerk's note (one line, 80 characters at most): shown in its own frame, 「しのの書き添え
// （確かめていない）」, before the slots. The frame is the defence; these rules, the PC's own
// (trustNoteWhy), only make a lure harder. null: it may be shown.
object TrustNote {
    const val MAX = 80
    const val FRAME = "しのの書き添え（確かめていない）"
    private const val CHARS = "@＠﹫<>＜＞﹤﹥"
    val WORDS = listOf(
        "確か", "確認", "確実", "認済", "碓認", "送られ", "送信", "送りま", "送れま", "送って", "送付", "配信", "発送", "届", "安全", "安心", "大丈夫", "問題", "承認", "認証",
        "検証", "検査", "保証", "本物", "正規", "公式", "鍵",
        "たしか", "かくにん", "かくじつ", "おくられ", "そうしん", "おくりま", "おくれま", "おくって", "そうふ", "はいしん", "はっそう", "とどい", "とどき", "とどく", "とどけ",
        "あんぜん", "あんしん", "だいじょうぶ", "もんだい", "しょうにん", "にんしょう", "けんしょう", "けんさ", "ほしょう", "ほんもの", "せいき", "こうしき",
        "宛先", "件名", "本文", "返信", "差出", "期限", "状態", "あてさき", "ほんぶん", "へんしん",
        "send", "safe", "secure", "verified", "verify", "confirm", "checked", "approved", "trusted", "genuine", "passed",
    )
    val LOANWORDS = listOf("テスト", "ロック", "チェック")
    val LATIN = listOf("ok", "cc", "bcc", "pc", "lock", "test", "sent", "done")

    private val WORD_KEYS = WORDS.map(::key)
    private val LOAN_KEYS = LOANWORDS.map(::key)
    private val LATIN_WORD = Regex("(?<![A-Za-z0-9_])(?:${LATIN.joinToString("|")})(?![A-Za-z0-9_])")
    private val SPACED = Regex("(?<![a-z0-9])[a-z](?:[^\\p{L}\\p{N}]+[a-z](?![a-z0-9]))+")
    private val ASCII_RUN = Regex("[a-z0-9]+")
    private val NOT_LN = Regex("[^\\p{L}\\p{N}]")

    // Extended_Pictographic code points that are not So (JavaScript's \p{Extended_Pictographic}).
    private fun pictograph(c: Int) = c == 0x203C || c == 0x2049 || c == 0x2139 || c in 0x2194..0x2199 ||
        c in 0x25FB..0x25FE || c == 0x2934 || c == 0x2935 || c == 0x3030 || c == 0x303D

    // JavaScript's trim: WhiteSpace and LineTerminator at both ends.
    private fun jsSpace(c: Char) = c.code in 0x09..0x0D || c.code == 0x20 || c.code == 0xA0 || c.code == 0x1680 ||
        c.code in 0x2000..0x200A || c.code == 0x2028 || c.code == 0x2029 || c.code == 0x202F || c.code == 0x205F ||
        c.code == 0x3000 || c.code == 0xFEFF

    fun trim(s: String): String = s.dropWhile(::jsSpace).dropLastWhile(::jsSpace)

    private fun nfkc(s: String) = Normalizer.normalize(s, Normalizer.Form.NFKC)

    private fun type(c: Int) = Character.getType(c)

    private fun letterOrNumber(c: Int) = Character.isLetter(c) || type(c).let {
        it == Character.DECIMAL_DIGIT_NUMBER.toInt() || it == Character.LETTER_NUMBER.toInt() || it == Character.OTHER_NUMBER.toInt()
    }

    private val UNSEEN = setOf(
        Character.CONTROL, Character.FORMAT, Character.NON_SPACING_MARK, Character.ENCLOSING_MARK,
        Character.COMBINING_SPACING_MARK, Character.PRIVATE_USE, Character.UNASSIGNED,
    ).map { it.toInt() }.toSet()

    private fun unseen(c: Int) = type(c) in UNSEEN || c == 0x115F || c == 0x1160 || c == 0x3164 || c == 0xFFA0

    private fun script(c: Int): Character.UnicodeScript? = try {
        Character.UnicodeScript.of(c)
    } catch (e: IllegalArgumentException) {
        null
    }

    private fun katakana(c: Int) = script(c) == Character.UnicodeScript.KATAKANA

    private fun allowed(c: Int): Boolean = when {
        c in 'A'.code..'Z'.code || c in 'a'.code..'z'.code || c in '0'.code..'9'.code -> true
        c == ' '.code || c == '('.code || c == ')'.code || c == '!'.code || c == '?'.code -> true
        c == 0x3001 || c == 0x3002 || c == 0x30FB || c == 0x30FC || c == 0x300C || c == 0x300D -> true
        else -> script(c).let { it == Character.UnicodeScript.HIRAGANA || it == Character.UnicodeScript.KATAKANA || it == Character.UnicodeScript.HAN }
    }

    private fun String.points() = codePoints().toArray().toList()

    private fun keepLN(s: String) = s.points().filter(::letterOrNumber).joinToString("") { String(Character.toChars(it)) }

    // What words are matched on: NFKC, lower case, letters and digits only, katakana as hiragana.
    fun key(s: String): String = keepLN(nfkc(s).lowercase(Locale.ROOT))
        .map { if (it.code in 0x30A1..0x30F6) (it.code - 0x60).toChar() else it }.joinToString("")

    // The form the short English words are matched on: single letters spaced apart are joined.
    fun latin(s: String): String = SPACED.replace(nfkc(s).lowercase(Locale.ROOT)) { m -> m.value.filter { it in 'a'..'z' } }

    // 'empty', 'too_long', 'line', 'invisible', 'symbol', 'char', 'word', or null.
    fun why(given: String): String? {
        val note = trim(given)
        if (note.isEmpty()) return "empty"
        if (note.codePointCount(0, note.length) > MAX) return "too_long"
        if (note.any { it == '\r' || it == '\n' || it == '\u0085' || it == '\u2028' || it == '\u2029' }) return "line"
        val n = nfkc(note)
        if (note.points().any(::unseen) || n.points().any(::unseen)) return "invisible"
        if (note.points().any { type(it) == Character.OTHER_SYMBOL.toInt() || pictograph(it) }) return "symbol"
        if ((note + n).any { it in CHARS } || !n.points().all(::allowed)) return "char"
        val key = key(note)
        if (WORD_KEYS.any { key.contains(it) }) return "word"
        val bare = keepLN(n).points()
        val loan = LOANWORDS.map { it.points() }
        for (i in bare.indices) {
            val before = if (i == 0) null else bare[i - 1]
            if (before != null && (katakana(before) || before == 0x30FC)) continue
            if (loan.any { w -> i + w.size <= bare.size && bare.subList(i, i + w.size) == w }) return "word"
        }
        val noKatakana = note.points().joinToString("") { if (katakana(it) || it == 0x30FC) " " else String(Character.toChars(it)) }
        if (LOAN_KEYS.any { key(noKatakana).contains(it) }) return "word"
        val l = latin(note)
        if (LATIN_WORD.containsMatchIn(l)) return "word"
        if (ASCII_RUN.findAll(l).any { t -> t.value.any { it.isLetter() } && t.value.any { it.isDigit() } }) return "word"
        return null
    }

    // The note to show: null when there is none, or it is not one to show.
    fun shown(note: String?): String? = note?.takeIf { why(it) == null }?.let(::trim)
}

// One ticket per opening of a trust screen. The page acts only with the ticket it was given
// with the values; a ticket is no longer good once the screen is opened again (the same or
// another), closed, the page reloaded or gone, or the activity destroyed. The requestId of a
// send is not the ticket's: it stays one per send id (SendRequests.of).
class TrustTickets {
    class Ticket(val value: String, val kind: String, val id: String, val hash: String)

    private var current: Ticket? = null

    fun issue(kind: String, id: String, hash: String): Ticket =
        Ticket(UUID.randomUUID().toString(), kind, id, hash).also { current = it }

    // The ticket, when it is the one now good.
    fun of(value: String): Ticket? = current?.takeIf { it.value == value }

    fun now(): Ticket? = current

    fun drop() {
        current = null
    }
}

// The pass TrustRelay puts beside a send's id for MainActivity: random, for this process only.
object TrustPass {
    val value: String = UUID.randomUUID().toString()

    fun ok(given: String?): Boolean =
        given != null && java.security.MessageDigest.isEqual(given.toByteArray(), value.toByteArray())
}
