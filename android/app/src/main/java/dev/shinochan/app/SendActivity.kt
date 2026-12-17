package dev.shinochan.app

import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

// The phone's own screen before a mail goes (docs/connection.md, 「送る前の確認」): Android's
// views, not the page and not a WebView, so nothing the page or a mini-app draws can stand in
// for it. It reads the mail from the PC itself, shows it only when its hash is the PC's, and
// sends it only when 「送る」 is pressed, at least SendRules.WAIT_MS after it was shown.
class SendActivity : ComponentActivity() {
    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private val gate = ConfirmGate()
    private lateinit var door: SendDoor
    private lateinit var id: String

    // One per screen: a try again after no answer is the same request to the PC.
    private lateinit var requestId: String
    private var hash = ""
    private var busy = false
    private var over = false

    private lateinit var status: TextView
    private lateinit var content: LinearLayout
    private lateinit var send: Button
    private lateinit var cancel: Button
    private lateinit var close: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val asked = intent.getStringExtra(ID)
        if (asked == null || !SendRules.ID.matches(asked)) return finish()
        id = asked
        requestId = savedInstanceState?.getString(REQUEST) ?: UUID.randomUUID().toString()
        val keep = App.notify(this).keep
        door = SendDoor(HttpService.client) { Link.of(keep) }
        setContentView(layout())
        load()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(REQUEST, requestId)
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        worker.shutdown()
        super.onDestroy()
    }

    private fun load() {
        status.text = SendWords.LOADING
        worker.execute {
            val fetched = door.get(id)
            main.post { if (!isDestroyed) show(fetched) }
        }
    }

    private fun show(fetched: SendDoor.Fetched) {
        if (fetched is SendDoor.Fetched.No) return end(SendWords.fetchFailed(fetched.why))
        val ok = fetched as SendDoor.Fetched.Ok
        // The bytes as they came, or nothing at all.
        if (!SendRules.matches(ok.canonical, ok.hash)) return end(SendWords.MISMATCH)
        val mail = SendRules.read(ok.canonical) ?: return end(SendWords.UNREADABLE)
        hash = ok.hash
        fill(mail)
        val gone = SendWords.stateOf(ok.state)
        if (gone != null) return end(gone)
        status.text = ""
        status.visibility = View.GONE
        cancel.visibility = View.VISIBLE
        send.visibility = View.VISIBLE
        send.isEnabled = false
        // Once the mail is laid out on the screen, the wait begins.
        content.post {
            gate.shown(SystemClock.uptimeMillis())
            main.postDelayed({ if (!busy && !over) send.isEnabled = true }, SendRules.WAIT_MS)
        }
    }

    private fun pressSend() {
        if (busy || over || hash.isEmpty() || !gate.open(SystemClock.uptimeMillis())) return
        ask(SendWords.SENDING) { door.send(id, hash, requestId) }
    }

    private fun pressCancel() {
        if (busy || over) return
        ask(SendWords.CANCELLING) { door.cancel(id) }
    }

    private fun ask(doing: String, call: () -> String) {
        busy = true
        send.isEnabled = false
        cancel.isEnabled = false
        say(doing)
        worker.execute {
            val outcome = call()
            main.post { if (!isDestroyed) answered(outcome) }
        }
    }

    private fun answered(outcome: String) {
        busy = false
        if (SendWords.final(outcome)) return end(SendWords.outcome(outcome))
        // No answer: the same request again, when pressed.
        say(SendWords.outcome(outcome))
        send.text = SendWords.AGAIN
        send.isEnabled = true
        cancel.isEnabled = true
    }

    // Nothing more to do here but read what is shown and close.
    private fun end(words: String) {
        over = true
        say(words)
        send.visibility = View.GONE
        cancel.visibility = View.GONE
        close.visibility = View.VISIBLE
    }

    private fun say(words: String) {
        status.text = words
        status.visibility = View.VISIBLE
    }

    private fun fill(mail: SendView) {
        content.removeAllViews()
        field("宛先", mail.to.joinToString("\n") { it.shown() })
        if (mail.cc.isNotEmpty()) field("Cc", mail.cc.joinToString("\n") { it.shown() })
        if (mail.bcc.isNotEmpty()) field("Bcc", mail.bcc.joinToString("\n") { it.shown() })
        field("件名", mail.subject.ifEmpty { SendWords.NO_SUBJECT })
        if (mail.reply) note(SendWords.REPLY)
        if (mail.htmlDropped) note(SendWords.HTML_DROPPED)
        field("本文", mail.body)
    }

    private fun field(label: String, value: String) {
        content.addView(text(label, 13f, muted = true).apply { setPadding(0, dp(14), 0, dp(2)) })
        content.addView(text(value, 16f).apply { setTextIsSelectable(true) })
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
            // Not through something drawn over it (another app's window).
            filterTouchesWhenObscured = true
            isEnabled = false
            visibility = View.GONE
        }
        cancel = button(SendWords.CANCEL) { pressCancel() }.apply {
            filterTouchesWhenObscured = true
            visibility = View.GONE
        }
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

    private fun button(label: String, onTap: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { onTap() }
    }

    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

    companion object {
        const val ID = "send"
        private const val REQUEST = "requestId"

        fun intent(context: Context, id: String): Intent =
            Intent(context, SendActivity::class.java).putExtra(ID, id)
    }
}
