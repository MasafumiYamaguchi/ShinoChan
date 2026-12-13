package dev.shinochan.app

import android.os.Handler
import android.os.Looper

// The back gesture: the page is asked first (src/native/host.ts, onBack). JS is on another
// thread, so its answer comes a moment later; when none comes, the app steps back.
class Back(private val ask: (id: Int) -> Unit, private val leave: () -> Unit) {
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

    fun pressed() {
        if (!listening) return leave()
        if (open != 0) return
        open = ++last
        ask(open)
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

    private companion object {
        const val PATIENCE_MS = 500L
    }
}
