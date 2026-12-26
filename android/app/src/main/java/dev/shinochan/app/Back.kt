package dev.shinochan.app

import android.os.Handler
import android.os.Looper
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback

// The back gesture: the page is asked first (src/native/host.ts, onBack). JS is on another
// thread, so its answer comes a moment later; when none comes, the app steps back.
class Back(private val ask: (id: Int, left: Boolean) -> Unit, private val leave: () -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val late = Runnable {
        open = 0
        leave()
    }
    private var listening = false
    private var last = 0

    // The question without an answer yet, 0 when there is none.
    private var open = 0

    fun listen(on: Boolean) {
        main.post { listening = on }
    }

    // From version 14 Android says which edge the finger came from (the activity asks for that
    // in the manifest); before, every back is one from nowhere in particular.
    val gesture = object : OnBackPressedCallback(true) {
        private var left = false

        override fun handleOnBackStarted(backEvent: BackEventCompat) {
            left = fromLeft(backEvent.swipeEdge, backEvent.touchY)
        }

        override fun handleOnBackCancelled() {
            left = false
        }

        override fun handleOnBackPressed() {
            val was = left
            left = false
            pressed(was)
        }
    }

    private fun pressed(left: Boolean) {
        if (!listening) return leave()
        if (open != 0) return
        open = ++last
        ask(open, left)
        main.postDelayed(late, PATIENCE_MS)
    }

    fun answer(id: Int, handled: Boolean) {
        main.post {
            if (id != open) return@post
            open = 0
            main.removeCallbacks(late)
            if (!handled) leave()
        }
    }

    companion object {
        private const val PATIENCE_MS = 500L

        // The bar's button and a keyboard's key also say "left", but at no place on the screen.
        fun fromLeft(edge: Int, y: Float) = edge == BackEventCompat.EDGE_LEFT && y > 0f
    }
}
