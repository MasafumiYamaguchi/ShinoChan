package dev.shinochan.app

import android.app.Activity
import android.app.AlertDialog
import android.content.DialogInterface
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.Locale

// The phone's own question before a surface's reminder button makes one (docs/connection.md,
// 「画面の部品」): what and when, as the host shows them, and 「入れる」 only after a moment,
// so that a tap meant for the surface does not land on it. Its rules, apart from Android, in
// RemindRules (AppBridgeTest.kt).
object RemindRules {
    const val TEXT_MAX = 100
    const val WAIT_MS = 700L
    const val GAP_MS = 10_000L
    const val MINUTE_MS = 60_000L
    const val PER_MINUTE = 3

    private val WHEN = DateTimeFormatter.ofPattern("M月d日(E) H:mm", Locale.JAPAN)
    private val WHEN_YEAR = DateTimeFormatter.ofPattern("yyyy年M月d日(E) H:mm", Locale.JAPAN)
    private val REFUSED = Regex("[\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]")

    // The rule of remindText in src/state/remind.ts, the same: the words as they are (with
    // JavaScript's white space trimmed off already), not empty, no control or direction
    // characters, at most TEXT_MAX; spaces inside are left as they are. And a time with its
    // offset.
    fun invalid(text: String, at: String): Boolean {
        if (text.isEmpty() || text != AppRules.jsTrim(text) || text.length > TEXT_MAX) return true
        if (REFUSED.containsMatchIn(text)) return true
        return parse(at) == null
    }

    private fun parse(at: String): OffsetDateTime? = try {
        OffsetDateTime.parse(at, DateTimeFormatter.ISO_OFFSET_DATE_TIME)
    } catch (e: DateTimeParseException) {
        null
    }

    // 「12月17日(木) 15:00」 in the phone's zone; with the year when it is not this one.
    fun label(at: String, zone: ZoneId = ZoneId.systemDefault(), now: java.time.Instant = java.time.Instant.now()): String? {
        val time = parse(at)?.atZoneSameInstant(zone) ?: return null
        return time.format(if (time.year == now.atZone(zone).year) WHEN else WHEN_YEAR)
    }

    fun message(text: String, at: String, zone: ZoneId = ZoneId.systemDefault(), now: java.time.Instant = java.time.Instant.now()) =
        "${label(at, zone, now)}\n『$text』"

    // Asked too often: once in GAP_MS, PER_MINUTE a minute.
    fun tooOften(asked: List<Long>, now: Long): Boolean {
        val last = asked.lastOrNull()
        if (last != null && now - last < GAP_MS) return true
        return asked.count { now - it < MINUTE_MS } >= PER_MINUTE
    }
}

class RemindAsk(private val activity: Activity) {
    private val main = Handler(Looper.getMainLooper())
    private val asked = mutableListOf<Long>()
    private var showing: AlertDialog? = null

    // done: 'yes', 'no', 'limit', 'invalid' (src/native/apps.ts RemindConfirm). Any thread.
    fun ask(text: String, at: String, done: (String) -> Unit) = main.post {
        if (RemindRules.invalid(text, at)) return@post done("invalid")
        val now = SystemClock.elapsedRealtime()
        if (showing != null || RemindRules.tooOften(asked, now)) return@post done("limit")
        asked += now
        asked.removeAll { now - it >= RemindRules.MINUTE_MS }
        var answered = false
        val answer = { a: String ->
            if (!answered) {
                answered = true
                showing = null
                done(a)
            }
        }
        val dialog = AlertDialog.Builder(activity)
            .setTitle("リマインダーを追加しますか？")
            .setMessage(RemindRules.message(text, at))
            .setPositiveButton("追加") { _, _ -> answer("yes") }
            .setNegativeButton("キャンセル") { _, _ -> answer("no") }
            .setOnDismissListener { answer("no") }
            .create()
        showing = dialog
        dialog.setOnShowListener {
            val yes = dialog.getButton(DialogInterface.BUTTON_POSITIVE)
            yes.isEnabled = false
            main.postDelayed({ yes.isEnabled = true }, RemindRules.WAIT_MS)
        }
        if (activity.isFinishing) answer("no") else dialog.show()
    }
}
