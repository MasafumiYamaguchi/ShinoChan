package dev.shinochan.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.lifecycle.Lifecycle

// 「しのの部屋」: her room's screen over the page, to look at only. The host connects (RoomDoor)
// and draws (RoomView); the page only opens and closes it. The picture is kept in memory while
// shown, never written or logged. Connected only while open and the app is in sight.
class RoomHost(
    private val activity: ComponentActivity,
    private val root: FrameLayout,
    private val door: RoomDoor,
    // The mini-app, open or on the way, gives way.
    private val appsShut: () -> Unit,
    // The page under it is hidden from accessibility while this is open (true).
    private val cover: (Boolean) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val back = activity.onBackPressedDispatcher.addCallback(activity, false) { close() }

    // What is on the screen while open (main thread only).
    private class Open(val box: View, val view: RoomView, val panel: View, val word: TextView, val again: View, val over: (Boolean) -> Unit) {
        var watch: RoomDoor.Watch? = null

        // One retry by itself after a drop; given back once a connection has held (a ping).
        var retried = false
        var retry: Runnable? = null
    }

    private var open: Open? = null

    // A trust screen is up (TrustHost): it does not open, as AppHost.blocked.
    @Volatile var blocked = false

    fun isOpen(): Boolean = open != null

    // Which page's module opened it: a late destroy() of an older page does not close it.
    private var pages = 0
    private var openedBy = 0

    fun newPage(): Int = synchronized(this) { ++pages }

    // Any thread.
    fun open(page: Int, theme: String) {
        main.post {
            if (blocked || activity.isDestroyed) return@post
            openedBy = page
            if (open != null) return@post
            appsShut()
            show(theme)
        }
    }

    fun pageGone(page: Int) {
        main.post { if (page == openedBy) close() }
    }

    private fun show(theme: String) {
        val dark = theme == "dark"
        // The colours of src/styles/tokens.css.
        val pick = { light: String, night: String -> Color.parseColor(if (dark) night else light) }
        val bg = pick("#f7f6f4", "#161517")
        val surface = pick("#ffffff", "#201f22")
        val ink = pick("#1f1d21", "#f2f0f3")
        val muted = pick("#6a656c", "#aaa5ad")
        val primary = pick("#232026", "#ece9ef")
        val onPrimary = pick("#ffffff", "#1f1d21")
        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), activity.resources.displayMetrics).toInt() }
        val bold = Page.font(activity, "ShinoRounded-700")
        val medium = Page.font(activity, "ShinoRounded-500")
        val round = { color: Int, radius: Int ->
            GradientDrawable().apply {
                setColor(color)
                cornerRadius = dp(radius).toFloat()
            }
        }

        // The page's TopBar: back at the left, the title in the middle.
        val title = TextView(activity).apply {
            text = "しのの部屋"
            typeface = bold
            setTextColor(ink)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            gravity = Gravity.CENTER
            maxLines = 1
        }
        val shut = ImageView(activity).apply {
            setImageDrawable(Chevron(ink, dp(24)))
            scaleType = ImageView.ScaleType.CENTER
            contentDescription = "戻る"
            isClickable = true
            isFocusable = true
            setOnClickListener { close() }
        }
        val strip = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(4), dp(8), dp(8))
            addView(shut, LinearLayout.LayoutParams(dp(44), dp(44)))
            addView(title, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginEnd = dp(44) })
        }
        val view = RoomView(activity)
        val word = TextView(activity).apply {
            typeface = medium
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
        }
        val again = TextView(activity).apply {
            text = "再試行"
            typeface = bold
            setTextColor(onPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            background = round(primary, 24)
            minHeight = dp(48)
            setPadding(dp(22), 0, dp(22), 0)
            isClickable = true
            isFocusable = true
            ViewCompat.setAccessibilityDelegate(this, AS_BUTTON)
            setOnClickListener { open?.let { connect(it, fresh = true) } }
        }
        val panel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), 0, dp(24), 0)
            addView(word, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
            addView(again, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(14) })
        }
        // Over the last picture, while it connects again, the words stand on a surface.
        val over = { on: Boolean ->
            word.background = if (on) round(surface, 12) else null
            word.setTextColor(if (on) ink else muted)
            if (on) word.setPadding(dp(16), dp(8), dp(16), dp(8)) else word.setPadding(0, 0, 0, 0)
        }
        val screen = FrameLayout(activity).apply {
            addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(panel, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
        }
        val column = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            addView(strip, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(screen, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        }
        val box = FrameLayout(activity).apply {
            setBackgroundColor(bg)
            // Nothing under it is touched while it is open.
            isClickable = true
            isFocusable = true
            addView(column, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        ViewCompat.setOnApplyWindowInsetsListener(box) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        val o = Open(box, view, panel, word, again, over)
        open = o
        root.addView(box, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        ViewCompat.requestApplyInsets(box)
        // A keyboard the page had up would lie over the picture.
        WindowCompat.getInsetsController(activity.window, box).hide(WindowInsetsCompat.Type.ime())
        back.isEnabled = true
        cover(true)
        say(o, CONNECTING, again = false)
        if (activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) connect(o, fresh = true)
    }

    private fun say(o: Open, words: String?, again: Boolean) {
        o.panel.visibility = if (words == null) View.GONE else View.VISIBLE
        o.word.text = words ?: ""
        o.over(o.view.hasPicture())
        o.again.visibility = if (again) View.VISIBLE else View.GONE
    }

    // A new connection with a thread of its own (a given up one may still be on its way out).
    private fun connect(o: Open, fresh: Boolean) {
        drop(o)
        if (fresh) o.retried = false
        say(o, CONNECTING, again = false)
        val watch = door.watch()
        o.watch = watch
        Thread({ read(o, watch) }, "room").start()
    }

    private fun drop(o: Open) {
        o.retry?.let { main.removeCallbacks(it) }
        o.retry = null
        o.watch?.cancel()
        o.watch = null
    }

    // The reader thread: draws into a picture of its own, and hands it over at each frame.
    private fun read(o: Open, watch: RoomDoor.Watch) {
        var back: Bitmap? = null
        var canvas: Canvas? = null
        var said = false
        val ended = try {
            watch.run { msg ->
                when (msg) {
                    is RoomMsg.Size -> {
                        back = Bitmap.createBitmap(msg.width, msg.height, Bitmap.Config.ARGB_8888)
                            .apply { eraseColor(Color.BLACK) }
                            .also { canvas = Canvas(it) }
                    }
                    is RoomMsg.Rect -> {
                        val part = BitmapFactory.decodeByteArray(msg.png, 0, msg.png.size)
                            ?: throw BadFrame("png")
                        canvas?.drawBitmap(part, msg.x.toFloat(), msg.y.toFloat(), null)
                        part.recycle()
                    }
                    RoomMsg.Frame -> back?.let { whole ->
                        o.view.show(whole) { !watch.cancelled }
                        if (!said) {
                            said = true
                            main.post { if (current(o, watch)) say(o, null, again = false) }
                        }
                    }
                    RoomMsg.Ping -> main.post { if (current(o, watch)) o.retried = false }
                    is RoomMsg.End -> Unit // RoomDoor's.
                }
            }
        } catch (e: OutOfMemoryError) {
            watch.cancel()
            RoomDoor.Ended(RoomFault.LOST, false)
        } catch (e: RuntimeException) {
            watch.cancel()
            RoomDoor.Ended(RoomFault.LOST, false)
        }
        main.post { over(o, watch, ended) }
    }

    private fun current(o: Open, watch: RoomDoor.Watch) = open === o && o.watch === watch

    // A connection ended by itself (not one that was given up).
    private fun over(o: Open, watch: RoomDoor.Watch, ended: RoomDoor.Ended) {
        if (!current(o, watch)) return
        o.watch = null
        if (ended.up && ended.fault == RoomFault.LOST && !o.retried) {
            o.retried = true
            say(o, CONNECTING, again = false)
            o.retry = Runnable { if (open === o) connect(o, fresh = false) }.also { main.postDelayed(it, RETRY_MS) }
        } else {
            o.view.clear()
            say(o, ended.fault.words, again = true)
        }
    }

    // ‹, back, the page, a mini-app, a trust screen. Main thread.
    fun close() {
        val o = open ?: return
        open = null
        back.isEnabled = false
        drop(o)
        o.view.clear()
        root.removeView(o.box)
        cover(false)
    }

    // The app is out of sight / back in sight.
    fun stop() {
        open?.let { drop(it) }
    }

    fun start() {
        open?.let { if (it.watch == null) connect(it, fresh = true) }
    }

    // The page's chevron-left (src/ui/icons.ts), in its 24-unit box.
    private class Chevron(color: Int, private val side: Int) : Drawable() {
        private val path = Path().apply {
            moveTo(15f, 6f)
            lineTo(9f, 12f)
            lineTo(15f, 18f)
        }
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            style = Paint.Style.STROKE
            strokeWidth = 2f
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }

        override fun draw(canvas: Canvas) {
            canvas.save()
            canvas.translate(bounds.left.toFloat(), bounds.top.toFloat())
            canvas.scale(side / 24f, side / 24f)
            canvas.drawPath(path, paint)
            canvas.restore()
        }

        override fun getIntrinsicWidth() = side
        override fun getIntrinsicHeight() = side
        override fun setAlpha(alpha: Int) = Unit
        override fun setColorFilter(filter: ColorFilter?) = Unit

        @Deprecated("Deprecated in Java")
        override fun getOpacity() = PixelFormat.TRANSLUCENT
    }

    private companion object {
        // Read out as a button, which a plain text is not.
        val AS_BUTTON = object : AccessibilityDelegateCompat() {
            override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfoCompat) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                info.className = "android.widget.Button"
            }
        }
        const val CONNECTING = "接続中…"
        const val RETRY_MS = 2_000L
    }
}
