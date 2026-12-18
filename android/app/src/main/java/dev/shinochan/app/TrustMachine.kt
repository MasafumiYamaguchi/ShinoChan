package dev.shinochan.app

import org.json.JSONArray
import org.json.JSONObject

// What the trust screen's decisions need from Android (TrustHost gives them; TrustMachineTest a
// fake with its own clock). Every call back comes on the machine's thread (the main thread).
interface TrustPorts {
    // SystemClock.uptimeMillis (the gate) and elapsedRealtime (the time left).
    fun uptime(): Long
    fun elapsed(): Long

    // The PC, off the machine's thread. back(what came, elapsed() when it came, lostDetail).
    fun fetch(kind: String, id: String, back: (SendDoor.Fetched, Long, String) -> Unit)
    fun send(id: String, hash: String, requestId: String, back: (outcome: String, detail: String) -> Unit)
    fun cancel(id: String, back: (outcome: String, detail: String) -> Unit)
    // The answer to a call the PC holds (yes or no): POST /v1/approvals/{id}.
    fun approve(id: String, hash: String, answer: String, back: (outcome: String, detail: String) -> Unit)

    // run after ms; the result takes it back.
    fun later(ms: Long, run: () -> Unit): () -> Unit

    // A message for the page (JS event shinoTrust); a notification's screen for the page to
    // open (shinoOpenTrust); SendActivity.
    fun toPage(message: String)
    fun openOnPage(kind: String, id: String)
    fun fallback(id: String)

    // The activity is there.
    fun alive(): Boolean

    // The mini-app box (AppHost): open now; closed (and its asking forgotten); blocked or not.
    fun appsOpen(): Boolean
    fun appsShut()
    fun appsBlocked(on: Boolean)

    // The window: FLAG_SECURE now, set or cleared; other apps' overlays hidden or not (false:
    // there is no such thing before Android 12).
    fun secure(): Boolean
    fun setSecure(on: Boolean)
    fun hideOverlays(on: Boolean): Boolean
}

// The trust screen's host side, without Android (TrustHost runs it on the main thread;
// docs/connection.md 「信頼画面」). The page shows /confirm/{kind}/{id} and asks for it with
// begin(); from then on, until it closes it:
//   - FLAG_SECURE is on (set before any value goes to the page), other apps' overlays are
//     hidden (Android 12 and later), and the mini-app box is closed and cannot open. A touch
//     through any window over the app is dropped by MainActivity while `up`.
//   - The values come from GET /v1/trust/{kind}/{id}, here; the hash and the values are
//     checked (SendRules), and the page gets the slots with a one-time ticket.
//   - The page can only act(ticket, action): the ticket must be the screen's, no mini-app box
//     there, and for 「送信」 the 700 ms gate open (from the values, the page's drawn() and each
//     return of the screen to the front and of the window's focus). The send goes with the
//     send's own requestId (SendRequests), whatever the ticket.
//   - Only an older PC (404 no_route) or a notification's screen the page did not take within
//     PAGE_WAIT_MS opens SendActivity; never a refusal, a hash that does not match, or values
//     that cannot be read.
class TrustMachine(private val ports: TrustPorts) {
    private val tickets = TrustTickets()

    // The screen that is open: asked for, and its values once they came.
    private class Screen(val kind: String, val id: String) {
        var ticket: TrustTickets.Ticket? = null
        var mail: SendView? = null
        var card: ApproveView? = null
        val approve get() = kind == "approve"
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
    private val timers = mutableListOf<() -> Unit>()

    // The guards are on (from begin() until the screen ends).
    @Volatile var up = false
        private set
    private var secureBefore = false
    private var hidOverlays = false

    // The page listens for shinoOpenTrust (it is there); a notification's id waits for it
    // otherwise. listen(), leave() and takePending() come from the JS thread. Each page (its
    // TrustModule) has its own generation: an older page's late "not listening" (its module
    // destroyed after the new page listened) is not the new page's.
    private var pages = 0
    @Volatile private var listener = 0
    private val listening get() = listener != 0
    private var pending: String? = null
    private var pendingTimer: (() -> Unit)? = null

    // --- From the page ----------------------------------------------------------------------

    fun begin(kind: String, id: String) {
        if (!ports.alive() || !valid(kind, id)) return
        // The one before is over, its ticket too; the guards stay on.
        drop()
        guardsOn()
        val s = Screen(kind, id)
        screen = s
        val mine = ++asking
        ports.fetch(kind, id) { got, at, detail -> if (mine == asking && screen === s) came(s, got, at, detail) }
    }

    fun drawn(ticket: String) {
        val s = screen ?: return
        if (s.ticket?.value != ticket || s.drawn) return
        s.drawn = true
        arm(s)
    }

    // done: sent, failed, unknown, cancelled, refused:<why>, lost[:<detail>], stale; for a call
    // the PC holds: approved:<turnId>, declined:<turnId> (the turn the answer started).
    fun act(ticket: String, action: String, done: (String) -> Unit) {
        val s = screen
        val t = tickets.of(ticket)
        if (s == null || t == null || s.ticket !== t) return done("stale")
        if (ports.appsOpen()) return done("refused:app_open")
        if (s.busy) return done("refused:busy")
        if (!s.waiting) return done("refused:not_waiting")
        val confirm = when ("${s.kind}:$action") {
            "send:send.confirm", "approve:approve.yes" -> true
            "send:send.cancel", "approve:approve.cancel" -> false
            else -> return done("refused:action")
        }
        if (confirm && !(s.drawn && resumed && focused && s.gate.open(ports.uptime()))) return done("refused:wait")
        s.busy = true
        disarm(s)
        val back = { outcome: String, detail: String -> answered(s, t, confirm, outcome, detail, done) }
        when {
            s.approve -> ports.approve(s.id, t.hash, if (confirm) "yes" else "no", back)
            confirm -> ports.send(s.id, t.hash, SendRequests.of(s.id), back)
            else -> ports.cancel(s.id, back)
        }
    }

    // The page left /confirm/{kind}/{id} (another one's leaving is not this one's).
    fun close(kind: String, id: String) {
        val s = screen
        if (s != null && (s.kind != kind || s.id != id)) return
        end()
    }

    // A new page's generation (its TrustModule's).
    @Synchronized
    fun newPage(): Int = ++pages

    @Synchronized
    fun listen(page: Int, on: Boolean) {
        if (on) {
            if (page >= listener) listener = page
        } else if (page == listener) {
            listener = 0
        }
    }

    // A page went: page null is whichever is there (a page started again, a fatal error).
    // false: an older page's, after a newer one listened; nothing of the newer one's ends.
    @Synchronized
    fun leave(page: Int?): Boolean {
        if (page != null && listener != 0 && listener != page) return false
        listener = 0
        return true
    }

    // The trust screen a notification asked for before the page listened: "kind/id".
    @Synchronized
    fun takePending(): String? {
        val id = pending ?: return null
        pending = null
        pendingTimer?.invoke()
        pendingTimer = null
        return "send/$id"
    }

    // The page went away (a reload, its module destroyed, a fatal error): no ticket of it is
    // good any more. (TrustHost leaves at once, on the JS thread, and ends on the main one.)
    fun pageGone(page: Int? = null) {
        if (leave(page)) end()
    }

    fun endPage() = end()

    // --- From the activity ------------------------------------------------------------------

    // A send's notification was tapped: the page opens its trust screen, or, while there is
    // no page yet, it waits for it PAGE_WAIT_MS and then SendActivity opens.
    @Synchronized
    fun openFromNotice(id: String) {
        if (!SendRules.ID.matches(id)) return
        if (listening) return ports.openOnPage("send", id)
        pendingTimer?.invoke()
        pending = id
        pendingTimer = ports.later(PAGE_WAIT_MS) {
            synchronized(this) {
                if (pending != id) return@later
                pending = null
                pendingTimer = null
            }
            ports.fallback(id)
        }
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
        val t = screen?.ticket ?: return
        say(t, "obscured")
    }

    fun destroy() = end()

    // --- The screen -------------------------------------------------------------------------

    private fun came(s: Screen, got: SendDoor.Fetched, at: Long, detail: String) {
        if (got !is SendDoor.Trusted) {
            val why = (got as? SendDoor.Fetched.No)?.why ?: "lost"
            // A call the PC holds has no screen of the host's: an older PC's is said so.
            if (why == "none" && !s.approve) {
                // An older PC: its own screen.
                send(JSONObject().put("t", "fallback").put("kind", s.kind).put("id", s.id))
                end()
                return ports.fallback(s.id)
            }
            return refuse(s, why, detail)
        }
        // The bytes as they came, or nothing at all.
        if (!SendRules.matches(got.canonical, got.hash)) return refuse(s, "hash_mismatch")
        if (s.approve) {
            s.card = ApproveRules.read(got.canonical) ?: return refuse(s, "unreadable")
        } else {
            s.mail = SendRules.read(got.canonical) ?: return refuse(s, "unreadable")
        }
        s.ticket = tickets.issue(s.kind, s.id, got.hash)
        took(s, got, at)
        s.gate.shown(ports.uptime())
        show(s)
        if (s.state == "sending") lookAgain(s)
        tick(s)
    }

    private fun took(s: Screen, got: SendDoor.Trusted, at: Long) {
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

    private fun left(s: Screen) = s.leftMs - (ports.elapsed() - s.at)

    // The slots to the page, when they changed.
    private fun show(s: Screen) {
        val t = s.ticket ?: return
        val slots = JSONArray()
        val shown = if (s.approve) TrustSlots.approve(s.card!!, s.state, left(s)) else TrustSlots.send(s.mail!!, s.state, left(s))
        for (one in shown) {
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
        ports.toPage(text)
    }

    private fun say(t: TrustTickets.Ticket, what: String) =
        send(JSONObject().put("t", "said").put("ticket", t.value).put("what", what))

    private fun send(message: JSONObject) = ports.toPage(message.toString())

    private fun after(ms: Long, run: () -> Unit) {
        timers += ports.later(ms, run)
    }

    // 「送信」 opens WAIT_MS from now, when the page has drawn the values and the app is in front.
    private fun arm(s: Screen) {
        disarm(s)
        if (!s.waiting || s.busy || !s.drawn || !resumed || !focused) return
        val mine = ++arming
        s.gate.shown(ports.uptime())
        after(SendRules.WAIT_MS) {
            if (mine != arming || screen !== s || !s.waiting || s.busy) return@after
            s.armed = true
            s.ticket?.let { send(JSONObject().put("t", "armed").put("ticket", it.value).put("on", true)) }
        }
    }

    private fun disarm(s: Screen) {
        arming++
        s.gate.closed()
        if (!s.armed) return
        s.armed = false
        s.ticket?.let { send(JSONObject().put("t", "armed").put("ticket", it.value).put("on", false)) }
    }

    private fun answered(
        s: Screen,
        t: TrustTickets.Ticket,
        confirm: Boolean,
        outcome: String,
        detail: String,
        done: (String) -> Unit,
    ) {
        s.busy = false
        // Another screen (or none) by now: the answer is not this page's.
        if (screen !== s || s.ticket !== t) return done("stale")
        if (s.approve) return answeredCall(s, outcome, detail, done)
        // A 503 after a send that got no answer: that send may have gone. As if lost: the
        // same request again, and the PC's record looked at.
        val lost = outcome == "lost" || (outcome == "starting" && s.sendLost)
        if (lost) {
            if (confirm) s.sendLost = true
            val said = if (outcome == "starting") "HTTP 503 starting" else detail
            done(if (said.isNotEmpty()) "lost:$said" else "lost")
            arm(s)
            if (outcome == "starting") refresh(s)
            return
        }
        s.over = true
        done(if (outcome in setOf("sent", "failed", "unknown", "cancelled")) outcome else "refused:$outcome")
        // A send that got no answer may have gone: what the PC says now is what happened.
        if (s.sendLost && (outcome == "not_waiting" || outcome == "was_unknown")) refresh(s)
    }

    // A call the PC holds: no answer, or the PC busy, asleep or starting, leaves it held (the
    // same answer can go again: the PC takes it once). Otherwise it is over here.
    private fun answeredCall(s: Screen, outcome: String, detail: String, done: (String) -> Unit) {
        when {
            outcome == "lost" -> {
                done(if (detail.isNotEmpty()) "lost:$detail" else "lost")
                arm(s)
            }
            outcome in HELD -> {
                done("refused:$outcome")
                arm(s)
            }
            outcome.startsWith("approved:") || outcome.startsWith("declined:") -> {
                s.over = true
                done(outcome)
            }
            else -> {
                s.over = true
                done("refused:$outcome")
            }
        }
    }

    // The record again: the state, the time left. The ticket stays; only the slots change.
    // A record with another hash is not this screen's any more.
    private fun refresh(s: Screen) {
        val t = s.ticket ?: return
        val mine = asking
        ports.fetch(s.kind, s.id) { got, at, _ ->
            if (mine != asking || screen !== s) return@fetch
            when {
                got is SendDoor.Trusted && got.hash == t.hash -> {
                    val was = s.state
                    took(s, got, at)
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
                // A call the PC held is gone (its two minutes, or the owner's next turn).
                s.approve && got is SendDoor.Fetched.No && got.why == "expired" -> {
                    s.over = true
                    disarm(s)
                    say(t, "expired")
                }
                else -> Unit
            }
        }
    }

    // The PC is sending it now (pressed on another screen): looked at again, quietly, for a
    // minute.
    private fun lookAgain(s: Screen) {
        val t = s.ticket ?: return
        if (++s.looks > LOOKS) return say(t, "sending_lost")
        after(LOOK_AGAIN_MS) { if (screen === s && !s.busy) refresh(s) }
    }

    // The time left, every TICK_MS while the mail waits; at 0 the PC is asked again.
    private fun tick(s: Screen) {
        after(TICK_MS) {
            if (screen !== s || !s.waiting) return@after
            show(s)
            if (left(s) <= 0) refresh(s) else tick(s)
        }
    }

    // The ticket is no good any more; the guards stay (another screen is being opened).
    private fun drop() {
        screen = null
        tickets.drop()
        asking++
        arming++
        timers.forEach { it() }
        timers.clear()
    }

    private fun end(keepGuards: Boolean = false) {
        drop()
        if (!keepGuards) guardsOff()
    }

    private fun guardsOn() {
        ports.appsShut()
        if (up) return
        up = true
        secureBefore = ports.secure()
        ports.setSecure(true)
        // It cannot be read back: only what was set here is taken off.
        hidOverlays = ports.hideOverlays(true)
        ports.appsBlocked(true)
    }

    private fun guardsOff() {
        if (!up) return
        up = false
        if (!secureBefore) ports.setSecure(false)
        if (hidOverlays) ports.hideOverlays(false)
        hidOverlays = false
        ports.appsBlocked(false)
    }

    companion object {
        const val LOOK_AGAIN_MS = 2_000L
        const val LOOKS = 30
        const val TICK_MS = 15_000L

        // What leaves a call the PC holds held (SendDoor.readApproved).
        val HELD = setOf("answering", "sleeping", "starting")

        // How long a notification's screen waits for the page before SendActivity opens.
        const val PAGE_WAIT_MS = 8_000L

        fun valid(kind: String, id: String) =
            kind in TrustRules.KINDS && TrustRules.KIND.matches(kind) && SendRules.ID.matches(id)
    }
}
