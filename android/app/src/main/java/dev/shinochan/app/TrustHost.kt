package dev.shinochan.app

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.ComponentActivity
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

// The trust screen's host side (Trust.kt, docs/connection.md 「信頼画面」). The page shows
// /confirm/{kind}/{id} and asks for it with open(); from then on, until it closes it:
//   - FLAG_SECURE is on (set before any value goes to the page), other apps' overlays are
//     hidden (Android 12 and later), a touch through any window over the app is dropped
//     (MainActivity.dispatchTouchEvent), and the mini-app box is closed and cannot open.
//   - The host reads GET /v1/trust/{kind}/{id} itself, checks the hash and the values
//     (SendRules), and gives the page its slots with a one-time ticket.
//   - The page can only act(ticket, action): the host checks the ticket, that no mini-app box
//     is there, and its own 700 ms gate (from the values or the screen's return to the front,
//     and after the page said it drew them); the send goes from here with the send's own
//     requestId. Only an older PC (404 no_route) or a page not there yet opens SendActivity.
// Everything here runs on the main thread; the calls from JS are posted to it.
class TrustHost(
    private val activity: ComponentActivity,
    private val door: SendDoor,
    private val apps: AppHost,
    // A message for the page (JS event shinoTrust, one JSON string).
    private val toPage: (String) -> Unit,
    // A notification's trust screen, for the page to open (JS event shinoOpenTrust).
    private val openOnPage: (kind: String, id: String) -> Unit,
    // SendActivity, for a PC without the trust route or a page that is not there.
    private val fallback: (id: String) -> Unit,
) {
    // Calls from JS, posted to the main thread; the screen's own delays go on timers, which
    // are cleared when the screen goes (the calls are not).
    private val main = Handler(Looper.getMainLooper())
    private val timers = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private val tickets = TrustTickets()

    // The screen that is open: asked for, and its values once they came.
    private class Screen(val kind: String, val id: String) {
        var ticket: TrustTickets.Ticket? = null
        var mail: SendView? = null
        var state = ""
        var note: String? = null
        var leftMs = 0L
        var at = 0L
        val gate = ConfirmGate()
        var drawn = false
        var armed = false
        var busy = false
        var over = false
        var sendLost = false
        var looks = 0
        var pushed = ""
        val waiting get() = !over && state == TrustTable.ACTIONS_WHILE
    }

    private var screen: Screen? = null
    private var asking = 0
    private var arming = 0
    private var resumed = false
    private var focused = false

    // The guards are on (from open() until the screen closes).
    @Volatile var up = false
        private set
    private var secureBefore = false
    private var hidOverlays = false

    // The page listens for shinoOpenTrust (the page is there); a notification's id waits for
    // it otherwise.
    @Volatile private var listening = false
    private var pending: String? = null
    private var pendingTimer: Runnable? = null

    // --- From the page (JS thread) --------------------------------------------------------

    // 'opening', or 'invalid' (not a kind and an id).
    fun open(kind: String, id: String): String {
        if (kind !in TrustRules.KINDS || !TrustRules.KIND.matches(kind) || !SendRules.ID.matches(id)) return "invalid"
        main.post { begin(kind, id) }
        return "opening"
    }

    fun drawn(ticket: String) = main.post {
        val s = screen ?: return@post
        if (s.ticket?.value != ticket || s.drawn) return@post
        s.drawn = true
        arm(s)
    }.let { }

    // done: sent, failed, unknown, cancelled, refused:<why>, lost[:<detail>], stale.
    fun act(ticket: String, action: String, done: (String) -> Unit) = main.post {
        val s = screen
        val t = tickets.of(ticket)
        if (s == null || t == null || s.ticket !== t) return@post done("stale")
        if (apps.isOpen()) return@post done("refused:app_open")
        if (s.busy) return@post done("refused:busy")
        if (!s.waiting) return@post done("refused:not_waiting")
        val confirm = when (action) {
            "send.confirm" -> true
            "send.cancel" -> false
            else -> return@post done("refused:action")
        }
        if (confirm && !(s.drawn && resumed && focused && s.gate.open(SystemClock.uptimeMillis()))) return@post done("refused:wait")
        s.busy = true
        disarm(s)
        val requestId = SendRequests.of(s.id)
        val hash = t.hash
        worker.execute {
            val outcome = if (confirm) door.send(s.id, hash, requestId) else door.cancel(s.id)
            val detail = door.lostDetail
            main.post { answered(s, confirm, outcome, detail, done) }
        }
    }.let { }

    // The page left /confirm/{kind}/{id}.
    fun close(kind: String, id: String) = main.post {
        val s = screen
        if (s != null && (s.kind != kind || s.id != id)) return@post
        end()
    }.let { }

    fun listen(on: Boolean) {
        listening = on
    }

    // The trust screen a notification asked for before the page listened: "kind/id".
    @Synchronized
    fun takePending(): String? {
        val id = pending ?: return null
        pending = null
        pendingTimer?.let { main.removeCallbacks(it) }
        pendingTimer = null
        return "send/$id"
    }

    // The page went away (a reload, its module destroyed, a fatal error): no ticket of it is
    // good any more.
    fun pageGone() {
        listening = false
        main.post { end() }
    }

    // --- From the activity (main thread) ------------------------------------------------------

    // A notification of a send was tapped: the page opens its trust screen, or, while there is
    // no page yet, it waits for it a while and then SendActivity opens.
    @Synchronized
    fun openFromNotice(id: String) {
        if (!SendRules.ID.matches(id)) return
        if (listening) return openOnPage("send", id)
        pendingTimer?.let { main.removeCallbacks(it) }
        pending = id
        val timer = Runnable {
            synchronized(this) {
                if (pending != id) return@Runnable
                pending = null
                pendingTimer = null
            }
            fallback(id)
        }
        pendingTimer = timer
        main.postDelayed(timer, PAGE_WAIT_MS)
    }

    fun resumed(on: Boolean) {
        resumed = on
        screen?.let { if (on) arm(it) else disarm(it) }
    }

    fun focused(on: Boolean) {
        focused = on
        screen?.let { if (on) arm(it) else disarm(it) }
    }

    // A touch through another window was dropped.
    fun obscured() {
        val s = screen ?: return
        val t = s.ticket ?: return
        say(t, "obscured")
    }

    fun destroy() {
        end()
        worker.shutdown()
    }

    // --- The screen ---------------------------------------------------------------------------

    private fun begin(kind: String, id: String) {
        if (activity.isDestroyed) return
        // The one before is over, its ticket too; the guards stay on.
        drop()
        guardsOn()
        val s = Screen(kind, id)
        screen = s
        val mine = ++asking
        worker.execute {
            val got = door.trust(kind, id)
            val at = SystemClock.elapsedRealtime()
            val detail = door.lostDetail
            main.post { if (mine == asking && screen === s) came(s, got, at, detail) }
        }
    }

    private fun came(s: Screen, got: SendDoor.Fetched, at: Long, detail: String) {
        if (got !is SendDoor.Trusted) {
            val why = (got as? SendDoor.Fetched.No)?.why ?: "lost"
            if (why == "none") {
                // An older PC: its own screen.
                send(JSONObject().put("t", "fallback").put("kind", s.kind).put("id", s.id))
                end()
                return fallback(s.id)
            }
            return refuse(s, why, detail)
        }
        // The bytes as they came, or nothing at all.
        if (!SendRules.matches(got.canonical, got.hash)) return refuse(s, "hash_mismatch")
        val mail = SendRules.read(got.canonical) ?: return refuse(s, "unreadable")
        s.ticket = tickets.issue(s.kind, s.id, got.hash)
        took(s, got, mail, at)
        s.gate.shown(SystemClock.uptimeMillis())
        show(s)
        if (s.state == "sending") lookAgain(s)
        tick(s)
    }

    private fun took(s: Screen, got: SendDoor.Trusted, mail: SendView, at: Long) {
        s.mail = mail
        s.state = got.state
        s.note = TrustNote.shown(got.note)
        s.leftMs = got.leftMs
        s.at = at
    }

    private fun refuse(s: Screen, why: String, detail: String = "") {
        s.over = true
        send(
            JSONObject().put("t", "refused").put("kind", s.kind).put("id", s.id)
                .put("why", if (why == "lost" && detail.isNotEmpty()) "lost:$detail" else why),
        )
    }

    private fun slotsOf(s: Screen): List<TrustSlot> {
        val left = s.leftMs - (SystemClock.elapsedRealtime() - s.at)
        return TrustSlots.send(s.mail!!, s.state, left)
    }

    // The slots to the page, when they changed.
    private fun show(s: Screen) {
        val t = s.ticket ?: return
        val slots = JSONArray()
        for (one in slotsOf(s)) {
            slots.put(
                JSONObject().put("slot", one.slot).put("heading", one.heading).put("lines", JSONArray(one.lines))
                    .apply { if (one.frame != null) put("frame", one.frame) },
            )
        }
        val message = JSONObject().put("t", "show").put("ticket", t.value).put("kind", s.kind).put("id", s.id)
            .put("slots", slots).put("note", s.note ?: JSONObject.NULL).put("state", s.state).put("waiting", s.waiting)
        val text = message.toString()
        if (text == s.pushed) return
        s.pushed = text
        toPage(text)
    }

    private fun say(t: TrustTickets.Ticket, what: String) =
        send(JSONObject().put("t", "said").put("ticket", t.value).put("what", what))

    private fun send(message: JSONObject) = toPage(message.toString())

    // 「送信」 opens WAIT_MS from now, when the page has drawn the values and the app is in front.
    private fun arm(s: Screen) {
        disarm(s)
        if (!s.waiting || s.busy || !s.drawn || !resumed || !focused) return
        val mine = ++arming
        s.gate.shown(SystemClock.uptimeMillis())
        timers.postDelayed({
            if (mine != arming || screen !== s || !s.waiting || s.busy) return@postDelayed
            s.armed = true
            s.ticket?.let { send(JSONObject().put("t", "armed").put("ticket", it.value).put("on", true)) }
        }, SendRules.WAIT_MS)
    }

    private fun disarm(s: Screen) {
        arming++
        s.gate.closed()
        if (!s.armed) return
        s.armed = false
        s.ticket?.let { send(JSONObject().put("t", "armed").put("ticket", it.value).put("on", false)) }
    }

    private fun answered(s: Screen, confirm: Boolean, outcome: String, detail: String, done: (String) -> Unit) {
        s.busy = false
        if (outcome == "lost") {
            if (confirm) s.sendLost = true
            done(if (detail.isNotEmpty()) "lost:$detail" else "lost")
            if (screen === s) arm(s)
            return
        }
        s.over = true
        done(if (outcome in setOf("sent", "failed", "unknown", "cancelled")) outcome else "refused:$outcome")
        // A send that got no answer may have gone: what the PC says now is what happened.
        if (screen === s && s.sendLost && (outcome == "not_waiting" || outcome == "was_unknown")) refresh(s)
    }

    // The record again: the state, the time left. The ticket stays; only the slots change.
    // A record with another hash is not this screen's any more.
    private fun refresh(s: Screen) {
        val t = s.ticket ?: return
        val mine = asking
        worker.execute {
            val got = door.trust(s.kind, s.id)
            val at = SystemClock.elapsedRealtime()
            main.post {
                if (mine != asking || screen !== s) return@post
                when {
                    got is SendDoor.Trusted && got.hash == t.hash -> {
                        val was = s.state
                        took(s, got, s.mail!!, at)
                        if (was != s.state) arm(s)
                        show(s)
                        if (s.state == "sending") lookAgain(s)
                    }
                    got is SendDoor.Trusted -> {
                        // Another mail under the same id: this ticket is over.
                        say(t, "stale")
                        end(keepGuards = true)
                    }
                    s.state == "sending" -> lookAgain(s)
                    else -> Unit
                }
            }
        }
    }

    // The PC is sending it now (pressed on another screen): looked at again, quietly, for a
    // minute.
    private fun lookAgain(s: Screen) {
        val t = s.ticket ?: return
        if (++s.looks > LOOKS) return say(t, "sending_lost")
        timers.postDelayed({ if (screen === s && !s.busy) refresh(s) }, LOOK_AGAIN_MS)
    }

    // The time left, every TICK_MS while the mail waits; at 0 the PC is asked again.
    private fun tick(s: Screen) {
        timers.postDelayed({
            if (screen !== s || !s.waiting) return@postDelayed
            show(s)
            val left = s.leftMs - (SystemClock.elapsedRealtime() - s.at)
            if (left <= 0) refresh(s) else tick(s)
        }, TICK_MS)
    }

    // The ticket is no good any more; the guards stay (another screen is being opened).
    private fun drop() {
        screen = null
        tickets.drop()
        asking++
        arming++
        timers.removeCallbacksAndMessages(null)
    }

    private fun end(keepGuards: Boolean = false) {
        drop()
        if (!keepGuards) guardsOff()
    }

    private fun guardsOn() {
        apps.shut()
        if (up) return
        up = true
        val window = activity.window
        secureBefore = window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        // It cannot be read back: only what was set here is taken off.
        if (Build.VERSION.SDK_INT >= 31) {
            window.setHideOverlayWindows(true)
            hidOverlays = true
        }
        apps.blocked = true
    }

    private fun guardsOff() {
        if (!up) return
        up = false
        val window = activity.window
        if (!secureBefore) window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        if (hidOverlays && Build.VERSION.SDK_INT >= 31) window.setHideOverlayWindows(false)
        hidOverlays = false
        apps.blocked = false
    }

    private companion object {
        const val LOOK_AGAIN_MS = 2_000L
        const val LOOKS = 30
        const val TICK_MS = 15_000L
        // How long a notification's screen waits for the page before SendActivity opens.
        const val PAGE_WAIT_MS = 8_000L
    }
}
