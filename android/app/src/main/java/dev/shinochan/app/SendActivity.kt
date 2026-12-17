package dev.shinochan.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

// The phone's own screen before a mail goes (docs/connection.md, 「送る前の確認」), kept in
// 0.6.x for a PC without the trust route (404 no_route) and a page that is not there yet; the
// page's trust screen (TrustHost.kt) is the one now. To go in 0.7.0. Android's
// views, not the page and not a WebView, so nothing the page or a mini-app draws can stand in
// for it. It reads the mail from the PC itself, shows it only when its hash is the PC's, and
// sends it only when 「送る」 is pressed, at least SendRules.WAIT_MS after it was shown (and
// after the screen last came back to the front). Other apps' overlays are hidden (Android 12
// and later), and a touch through any window over it is dropped.
class SendActivity : ComponentActivity() {
    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private val gate = ConfirmGate()
    private lateinit var door: SendDoor
    private lateinit var id: String

    // One per mail while the app runs (SendRequests): a try again after no answer, from here
    // or from the list, is the same request to the PC.
    private lateinit var requestId: String
    private var hash = ""
    private var busy = false
    private var over = false

    // The mail is shown and still waits: 「送る」 can be armed.
    private var waiting = false

    // What was asked last: a send that got no answer is offered again, a cancel never as one.
    private var last: String? = null
    private var sendLost = false

    // Each arming of 「送る」; an older one's delay does nothing.
    private var arming = 0

    // Looks again while the PC is sending, up to LOOKS (a minute).
    private var looks = 0

    private lateinit var status: TextView
    private lateinit var content: LinearLayout
    private lateinit var send: Button
    private lateinit var cancel: Button
    private lateinit var close: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Not in screenshots or the recent apps' pictures.
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        if (Build.VERSION.SDK_INT >= 31) window.setHideOverlayWindows(true)
        val asked = intent.getStringExtra(ID)
        if (asked == null || !SendRules.ID.matches(asked)) return finish()
        id = asked
        requestId = SendRequests.of(id, savedInstanceState?.getString(REQUEST))
        val keep = App.notify(this).keep
        door = SendDoor(HttpService.client) { Link.of(keep) }
        setContentView(layout())
        load()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::requestId.isInitialized) outState.putString(REQUEST, requestId)
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        worker.shutdown()
        super.onDestroy()
    }

    // Back in front (after a dialog, another app, the lock screen): the wait begins again.
    override fun onResume() {
        super.onResume()
        if (::send.isInitialized) arm()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!::send.isInitialized) return
        if (hasFocus) arm() else disarm()
    }

    // again: a look while the PC is sending, which keeps 「送っています」 on the screen.
    private fun load(again: Boolean = false) {
        if (!again) say(SendWords.LOADING)
        worker.execute {
            val fetched = door.get(id)
            main.post { if (!isDestroyed) show(fetched, again) }
        }
    }

    private fun show(fetched: SendDoor.Fetched, again: Boolean = false) {
        if (fetched is SendDoor.Fetched.No) {
            return end(if (again && fetched.why == "lost") SendWords.SENDING_LOST else SendWords.fetchFailed(fetched.why, door.lostDetail))
        }
        val ok = fetched as SendDoor.Fetched.Ok
        // The bytes as they came, or nothing at all.
        if (!SendRules.matches(ok.canonical, ok.hash)) return end(SendWords.MISMATCH, clear = true)
        val mail = SendRules.read(ok.canonical) ?: return end(SendWords.UNREADABLE, clear = true)
        hash = ok.hash
        fill(mail)
        if (ok.state == "sending") return sendingNow()
        val gone = SendWords.stateOf(ok.state)
        if (gone != null) return end(gone)
        waiting = true
        status.text = ""
        status.visibility = View.GONE
        close.visibility = View.GONE
        cancel.visibility = View.VISIBLE
        send.visibility = View.VISIBLE
        // Once the mail is laid out on the screen, the wait begins.
        content.post { arm() }
    }

    // The PC is sending it now (pressed on another screen): no button, a look again soon.
    private fun sendingNow() {
        waiting = false
        disarm()
        say(SendWords.SENDING_NOW)
        send.visibility = View.GONE
        cancel.visibility = View.GONE
        close.visibility = View.VISIBLE
        if (++looks > LOOKS) return end(SendWords.SENDING_LOST)
        main.postDelayed({ if (!isDestroyed && !busy && !over) load(again = true) }, LOOK_AGAIN_MS)
    }

    // 「送る」 opens WAIT_MS from now.
    private fun arm() {
        disarm()
        if (!waiting || busy || over) return
        val mine = ++arming
        gate.shown(SystemClock.uptimeMillis())
        main.postDelayed({ if (mine == arming && waiting && !busy && !over) send.isEnabled = true }, SendRules.WAIT_MS)
    }

    private fun disarm() {
        arming++
        gate.closed()
        send.isEnabled = false
    }

    private fun pressSend() {
        if (busy || over || !waiting || hash.isEmpty() || !gate.open(SystemClock.uptimeMillis())) return
        ask(SEND, SendWords.SENDING) { door.send(id, hash, requestId) }
    }

    private fun pressCancel() {
        if (busy || over || !waiting) return
        ask(CANCEL, SendWords.CANCELLING) { door.cancel(id) }
    }

    private fun ask(what: String, doing: String, call: () -> String) {
        busy = true
        last = what
        disarm()
        cancel.isEnabled = false
        say(doing)
        worker.execute {
            val outcome = call()
            main.post { if (!isDestroyed) answered(outcome) }
        }
    }

    private fun answered(outcome: String) {
        busy = false
        if (outcome == "lost") {
            if (last == SEND) {
                // The same request again, when pressed.
                sendLost = true
                say(SendWords.outcome(outcome, door.lostDetail))
                send.text = SendWords.AGAIN
                cancel.text = SendWords.CANCEL
            } else {
                // It may have been cancelled: nothing here offers to send again.
                say(SendWords.cancelLost(door.lostDetail))
                send.text = SendWords.SEND
                cancel.text = SendWords.CANCEL_AGAIN
            }
            cancel.isEnabled = true
            return arm()
        }
        // A send that got no answer may have gone: what the PC says now is what happened.
        if (sendLost && (outcome == "not_waiting" || outcome == "was_unknown")) return refresh()
        end(SendWords.outcome(outcome))
    }

    private fun refresh() {
        waiting = false
        busy = true
        worker.execute {
            val fetched = door.get(id)
            main.post {
                if (isDestroyed) return@post
                busy = false
                val state = (fetched as? SendDoor.Fetched.Ok)?.state
                when {
                    state == "sending" -> sendingNow()
                    state != null && state != "waiting" -> end(SendWords.stateOf(state) ?: SendWords.outcome("not_waiting"))
                    else -> end(SendWords.outcome("not_waiting"))
                }
            }
        }
    }

    // Nothing more to do here but read what is shown and close.
    private fun end(words: String, clear: Boolean = false) {
        over = true
        waiting = false
        if (clear) content.removeAllViews()
        say(words)
        send.visibility = View.GONE
        cancel.visibility = View.GONE
        close.visibility = View.VISIBLE
        disarm()
    }

    private fun say(words: String) {
        status.text = words
        status.visibility = View.VISIBLE
    }

    private fun fill(mail: SendView) {
        content.removeAllViews()
        // A mail to Cc or Bcc only has no To.
        if (mail.to.isEmpty()) field("宛先", SendWords.NO_TO) else addresses("宛先", mail.to)
        if (mail.cc.isNotEmpty()) addresses("Cc", mail.cc)
        if (mail.bcc.isNotEmpty()) addresses("Bcc", mail.bcc)
        field("件名", mail.subject.ifEmpty { SendWords.NO_SUBJECT })
        // Both, when the PC says which mail it answers and that it goes into its thread.
        mail.replyOf?.let { note(it) }
        if (mail.reply) note(SendWords.REPLY)
        if (mail.htmlDropped) note(SendWords.HTML_DROPPED)
        field("本文", mail.body)
    }

    private fun label(words: String) =
        content.addView(text(words, 13f, muted = true).apply { setPadding(0, dp(14), 0, dp(2)) })

    private fun field(name: String, value: String) {
        label(name)
        content.addView(text(value, 16f).apply { setTextIsSelectable(true) })
    }

    // Each address in a view of its own, left to right whatever the name says; the name,
    // when there is one, in another above it.
    private fun addresses(name: String, list: List<Address>) {
        label(name)
        for (a in list) {
            if (a.name.isNotBlank()) {
                content.addView(text(a.name, 14f, muted = true).apply { setPadding(0, dp(4), 0, 0) })
            }
            content.addView(
                text(a.address, 16f, bold = true).apply {
                    textDirection = View.TEXT_DIRECTION_LTR
                    textAlignment = View.TEXT_ALIGNMENT_VIEW_START
                    setTextIsSelectable(true)
                },
            )
        }
    }

    private fun note(words: String) {
        content.addView(text(words, 14f, bold = true).apply { setPadding(0, dp(12), 0, 0) })
    }

    private fun layout(): View {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val pad = dp(16)
        status = text("", 15f, bold = true).apply { setPadding(0, dp(8), 0, dp(8)) }
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        send = button(SendWords.SEND) { pressSend() }.apply {
            isEnabled = false
            visibility = View.GONE
        }
        cancel = button(SendWords.CANCEL) { pressCancel() }.apply { visibility = View.GONE }
        close = button(SendWords.CLOSE) { finish() }.apply { visibility = View.GONE }
        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            setPadding(0, dp(8), 0, 0)
            addView(close)
            addView(cancel)
            addView(View(this@SendActivity), LinearLayout.LayoutParams(dp(12), 1))
            addView(send)
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
            addView(text(SendWords.TITLE, 20f, bold = true))
            addView(status)
            addView(
                ScrollView(this@SendActivity).apply { addView(content) },
                LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f),
            )
            addView(buttons, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(pad + bars.left, pad + bars.top, pad + bars.right, pad + bars.bottom)
            insets
        }
        return root
    }

    private fun text(words: String, sp: Float, muted: Boolean = false, bold: Boolean = false) = TextView(this).apply {
        text = words
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        if (bold) typeface = Typeface.DEFAULT_BOLD
        if (muted) alpha = 0.65f
    }

    private fun button(label: String, onTap: () -> Unit) = GuardedButton(this) { say(SendWords.OBSCURED) }.apply {
        text = label
        isAllCaps = false
        setOnClickListener { onTap() }
    }

    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

    // A button that takes no touch through a window over it, whole or in part (Android 10 and
    // 11 have no hiding of overlays).
    @SuppressLint("AppCompatCustomView")
    private class GuardedButton(context: Context, private val dropped: () -> Unit) : Button(context) {
        init {
            filterTouchesWhenObscured = true
        }

        override fun onFilterTouchEventForSecurity(event: MotionEvent): Boolean {
            if (TouchRules.obscured(event.flags)) {
                // Said once a touch, at its start.
                if (event.actionMasked == MotionEvent.ACTION_DOWN) dropped()
                return false
            }
            return super.onFilterTouchEventForSecurity(event)
        }
    }

    companion object {
        const val ID = "send"
        private const val REQUEST = "requestId"
        private const val SEND = "send"
        private const val CANCEL = "cancel"
        private const val LOOK_AGAIN_MS = 2_000L
        private const val LOOKS = 30

        fun intent(context: Context, id: String): Intent =
            Intent(context, SendActivity::class.java).putExtra(ID, id)
    }
}

// Whether a touch came through another window (MotionEvent's flags, apart from Android).
object TouchRules {
    // MotionEvent.FLAG_WINDOW_IS_OBSCURED, and FLAG_WINDOW_IS_PARTIALLY_OBSCURED (API 29).
    const val OBSCURED = 0x1
    const val PARTIALLY_OBSCURED = 0x2

    fun obscured(flags: Int) = flags and (OBSCURED or PARTIALLY_OBSCURED) != 0
}
