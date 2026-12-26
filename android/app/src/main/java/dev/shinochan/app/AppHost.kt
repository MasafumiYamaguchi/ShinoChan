package dev.shinochan.app

import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.util.concurrent.Executors
import org.json.JSONObject

// A mini-app over the page (docs/connection.md, 「道具」): one at a time, in its own closed
// WebView (AppView), under a strip of the host's own that says whose it is and always
// closes it. The host fetches the app and its saved values itself (AppDoor), passes the
// shell one port, and checks every message of it again (AppRules). The app's words for her
// go to the page (JS event shinoAppSend), which sends them as a turn and answers.
class AppHost(
    private val activity: ComponentActivity,
    private val root: FrameLayout,
    private val door: AppDoor,
    // A JS event for the page.
    private val toPage: (event: String, args: Array<Any>) -> Unit,
    // The page under it is hidden from accessibility while an app is open (true).
    private val cover: (Boolean) -> Unit = {},
) {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val gate = SendGate.shared
    private val back = activity.onBackPressedDispatcher.addCallback(activity, false) { closeSoon("back") }

    // An app is about to be shown: what else is over the page goes (MainActivity).
    var beforeShow: () -> Unit = {}

    // The app that is open (main thread only).
    private class Open(
        val app: AppDoc,
        val box: View,
        val web: WebView,
        val status: TextView,
        val kv: KvCopy,
    ) {
        var port: WebMessagePort? = null
        var touched: Long? = null
        val flood = Flood()
        val batch = KvBatch()
        var batching = false

        // Closing (why), once the shell has sent what was waiting.
        var closing: String? = null

        // Words for her waiting for the page's answer: the page's number → the shell's id.
        val sends = HashMap<Int, Pending>()
    }

    private class Pending(val id: Int, val text: String)

    private var open: Open? = null
    private var asking = 0
    private var reqs = 0

    // A trust screen is up (TrustHost): no app opens, as its box would be over the screen in
    // the same window, where no window flag sees it.
    @Volatile var blocked = false

    // An app's box is there (main thread): a trust screen acts only without one.
    fun isOpen(): Boolean = open != null

    // A trust screen opens: the app on the way is given up, the open one closes (its saved
    // values still go).
    fun shut() {
        ++asking
        closeSoon("trust")
    }

    // Her room's screen opens: the same, told as 'other'.
    fun giveWay() {
        ++asking
        closeSoon("other")
    }

    // Called from the JS thread. done: an OpenResult of src/native/apps.ts.
    fun open(id: String, theme: String, done: (String) -> Unit) {
        if (!AppRules.APP_ID.matches(id)) return done("unknown")
        if (!AppView.supported(activity)) return done("old-webview")
        if (blocked) return done("blocked")
        main.post {
            if (blocked) return@post done("blocked")
            closeSoon("other")
            val mine = ++asking
            io.execute {
                val got = fetch(id)
                main.post {
                    if (activity.isDestroyed) return@post done("lost")
                    // Given up meanwhile (the page went on, or another was asked for).
                    if (mine != asking) return@post done("cancelled")
                    if (blocked) return@post done("blocked")
                    when (got) {
                        // A lost one says what it was (src/native/apps.ts, readLost).
                        is AppDoor.Got.No -> done(if (got.why == "lost" && got.detail.isNotEmpty()) "lost:${got.detail}" else got.why)
                        is AppDoor.Got.Ok -> {
                            show(got.value.first, got.value.second, theme)
                            done("ok")
                        }
                    }
                }
            }
        }
    }

    // The page no longer wants the app it asked for: if it comes, it is not shown.
    fun cancelOpen() = main.post { ++asking }.let { }

    private fun fetch(id: String): AppDoor.Got<Pair<AppDoc, JSONObject>> {
        val doc = door.doc(id)
        if (doc !is AppDoor.Got.Ok) return doc as AppDoor.Got.No
        return when (val kv = door.kv(id)) {
            is AppDoor.Got.Ok -> AppDoor.Got.Ok(doc.value to kv.value)
            is AppDoor.Got.No -> kv
        }
    }

    // In debug builds: a page of the APK's own as an app, with nothing saved (the attack
    // pages of the device check, docs/connection.md).
    fun openLocal(name: String, html: String, theme: String) = main.post {
        if (blocked) return@post
        close("other")
        ++asking
        show(AppDoc("a_00000000", name, 1, html), JSONObject(), theme)
    }

    private fun show(app: AppDoc, kv: JSONObject, theme: String) {
        // One still closing goes now.
        close("other")
        if (blocked) return
        beforeShow()
        val dark = theme == "dark"
        val bg = Color.parseColor(if (dark) "#161517" else "#f7f6f4")
        val ink = Color.parseColor(if (dark) "#f2f0f3" else "#1f1d21")
        val muted = Color.parseColor(if (dark) "#aaa5ad" else "#6a656c")
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), activity.resources.displayMetrics).toInt() }

        val title = TextView(activity).apply {
            text = "しのの道具: ${app.name}"
            setTextColor(ink)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        // What was last sent to her, under the name: 「<名前>から: …」.
        val status = TextView(activity).apply {
            setTextColor(muted)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            visibility = View.GONE
        }
        val words = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            addView(title, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(status, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        val shut = TextView(activity).apply {
            text = "×"
            contentDescription = "閉じる"
            setTextColor(ink)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            gravity = Gravity.CENTER
            isClickable = true
            setOnClickListener { closeSoon("closed") }
        }
        val strip = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), 0, dp(4), 0)
            addView(words, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(shut, LinearLayout.LayoutParams(dp(48), dp(48)))
        }
        lateinit var opened: Open
        val web = AppView.make(
            activity,
            object : AppView.Listener {
                override fun loaded() = main.post { connect(opened, theme) }.let { }

                override fun gone() = main.post { if (open === opened) close("gone") }.let { }
            },
        )
        web.setBackgroundColor(bg)
        // The host's own record of a touch: the page cannot make one.
        web.setOnTouchListener { _, e ->
            if (e.actionMasked == MotionEvent.ACTION_DOWN || e.actionMasked == MotionEvent.ACTION_UP) {
                opened.touched = SystemClock.uptimeMillis()
            }
            false
        }
        val column = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            addView(strip, LinearLayout.LayoutParams(MATCH_PARENT, dp(56)))
            addView(web, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        }
        val box = FrameLayout(activity).apply {
            setBackgroundColor(bg)
            // Nothing under it is touched while it is open.
            isClickable = true
            isFocusable = true
            addView(column, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        // The bars, and the keyboard (the activity does not resize: adjustNothing).
        ViewCompat.setOnApplyWindowInsetsListener(box) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            insets
        }
        opened = Open(app, box, web, status, KvCopy(kv))
        open = opened
        root.addView(box, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        ViewCompat.requestApplyInsets(box)
        back.isEnabled = true
        cover(true)
        val shell = activity.assets.open(AppView.SHELL).use { it.readBytes().toString(Charsets.UTF_8) }
        web.loadDataWithBaseURL("${AppView.ORIGIN}/", shell, "text/html", "utf-8", null)
    }

    // The shell is there: one port to it, then the app.
    private fun connect(o: Open, theme: String) {
        if (open !== o || o.port != null) return
        val ports = o.web.createWebMessageChannel()
        o.port = ports[0]
        ports[0].setWebMessageCallback(
            object : WebMessagePort.WebMessageCallback() {
                override fun onMessage(port: WebMessagePort, message: WebMessage) {
                    if (open !== o) return
                    // More than the shell lets through: something else speaks. Closed.
                    if (o.flood.hit(SystemClock.uptimeMillis())) return close("flood")
                    heard(o, FromShell.read(message.data))
                }
            },
            main,
        )
        o.web.postWebMessage(WebMessage(PORT_WORD, arrayOf(ports[1])), Uri.parse(AppView.ORIGIN))
        ports[0].postMessage(WebMessage(ToShell.init(o.app, JSONObject(o.kv.snapshot()), theme)))
    }

    private fun reply(o: Open, message: String) {
        if (open === o) o.port?.postMessage(WebMessage(message))
    }

    private fun heard(o: Open, m: FromShell?) {
        when (m) {
            null -> Unit
            FromShell.Close -> close("closed")
            FromShell.Flushed -> o.closing?.let { close(it) }
            is FromShell.Kv -> {
                val why = o.kv.write(m.set)
                if (why != null) return reply(o, ToShell.re(m.id, false, why))
                o.batch.add(m.id, m.set)
                if (!o.batching) {
                    o.batching = true
                    main.postDelayed({ save(o) }, AppRules.BATCH_MS)
                }
            }
            is FromShell.Send -> {
                val text = AppRules.appText(m.text)
                val data = m.data
                val why = when {
                    text.isEmpty() || m.text.length > AppRules.TEXT_MAX -> "invalid"
                    data != null && data.length > AppRules.DATA_MAX -> "invalid"
                    else -> gate.check(o.app.id, SystemClock.uptimeMillis(), o.touched)
                }
                if (why != null) return reply(o, ToShell.re(m.id, false, why))
                val req = ++reqs
                o.sends[req] = Pending(m.id, text)
                toPage("shinoAppSend", arrayOf(req, o.app.id, o.app.name, o.app.version, text, data ?: ""))
                // No answer from the page: it may have gone, so it counts.
                main.postDelayed({ answerHere(req, "lost", taken = true) }, ANSWER_MS)
            }
        }
    }

    // The saved values that waited, to the PC, body by body until one is refused. Each id is
    // answered by the bodies its keys went in; what the PC did not store leaves the copy.
    private fun save(o: Open) {
        o.batching = false
        if (o.batch.isEmpty) return
        val taken = o.batch.take()
        val at = taken.bodies.flatMap { it.set.keys }.associateWith { o.kv.version(it) }
        val id = o.app.id
        if (id == LOCAL) {
            taken.bodies.forEach { o.kv.stored(it.set) }
            return taken.ids.keys.forEach { reply(o, ToShell.re(it, true)) }
        }
        io.execute {
            var saved = 0
            var why = "lost"
            for (body in taken.bodies) {
                val got = door.put(id, body.text)
                if (got is AppDoor.Got.No) {
                    why = got.why
                    break
                }
                saved++
            }
            main.post {
                taken.bodies.take(saved).forEach { o.kv.stored(it.set) }
                taken.bodies.drop(saved).forEach { b -> o.kv.undo(b.set.keys.associateWith { at.getValue(it) }) }
                for ((shellId, no) in taken.answers(saved, why)) reply(o, ToShell.re(shellId, no == null, no))
            }
        }
    }

    // The page's answer to shinoAppSend (any thread).
    fun answerSend(req: Int, result: String) = main.post { answerHere(req, result, taken = result == "ok") }.let { }

    private fun answerHere(req: Int, result: String, taken: Boolean) {
        val o = open ?: return
        val sent = o.sends.remove(req) ?: return
        val ok = result == "ok"
        gate.done(o.app.id, SystemClock.uptimeMillis(), taken)
        reply(o, ToShell.re(sent.id, ok, if (ok) null else result))
        if (ok) {
            o.status.text = "${o.app.name}から: ${sent.text}"
            o.status.visibility = View.VISIBLE
            main.postDelayed({ if (open === o) o.status.visibility = View.GONE }, STATUS_MS)
        }
    }

    // ×, back, another app: the shell is asked to send the saved values that wait, and the app
    // closes when it has (or after FLUSH_MS). Out of sight at once.
    private fun closeSoon(why: String) {
        val o = open ?: return
        val port = o.port
        if (o.closing != null || port == null) return close(why)
        o.closing = why
        back.isEnabled = false
        o.box.visibility = View.GONE
        cover(false)
        port.postMessage(WebMessage(ToShell.flush()))
        main.postDelayed({ if (open === o) close(why) }, FLUSH_MS)
    }

    // why: 'closed' (its × or shino.close), 'back', 'gone' (its renderer stopped), 'flood' (too
    // many messages), 'other' (another app), 'page' (the page went away), 'trust' (a trust
    // screen opened). The page hears of it
    // (the first reason, when it was already closing).
    fun close(why: String) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post { close(why) }
            return
        }
        val o = open ?: return
        open = null
        back.isEnabled = false
        // What was written is still sent.
        save(o)
        // Cut off while the page sent them: they may have gone, so they count.
        repeat(o.sends.size) { gate.done(o.app.id, SystemClock.uptimeMillis(), true) }
        o.sends.clear()
        o.port?.close()
        root.removeView(o.box)
        o.web.destroy()
        cover(false)
        toPage("shinoAppClosed", arrayOf(o.closing ?: why))
    }

    fun destroy() {
        asking++
        close("page")
        io.shutdown()
    }

    private companion object {
        const val PORT_WORD = "shino-port"
        const val LOCAL = "a_00000000"
        const val ANSWER_MS = 15_000L
        const val STATUS_MS = 5_000L
        const val FLUSH_MS = 150L
    }
}
