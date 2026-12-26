package dev.shinochan.app

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.ComponentActivity
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

// The trust screen's host side on Android: the decisions are TrustMachine's (tested on the
// JVM, TrustMachineTest.kt); here are only the threads, the clocks, the window and the PC.
// The calls from JS are posted to the main thread, where the machine runs; the PC is asked on
// a worker and answers back on the main thread.
class TrustHost(
    private val activity: ComponentActivity,
    private val door: SendDoor,
    private val apps: AppHost,
    // Her room's screen is a box over the page too, and follows the apps' rules.
    private val room: RoomHost,
    // A message for the page (JS event shinoTrust, one JSON string).
    toPage: (String) -> Unit,
    // A notification's trust screen, for the page to open (JS event shinoOpenTrust).
    openOnPage: (kind: String, id: String) -> Unit,
    // SendActivity, for a PC without the trust route or a page that is not there.
    fallback: (id: String) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()

    private val machine = TrustMachine(
        object : TrustPorts {
            override fun uptime() = SystemClock.uptimeMillis()

            override fun elapsed() = SystemClock.elapsedRealtime()

            override fun fetch(kind: String, id: String, back: (SendDoor.Fetched, Long, String) -> Unit) = off {
                val got = door.trust(kind, id)
                val at = SystemClock.elapsedRealtime()
                val detail = door.lostDetail
                main.post { back(got, at, detail) }
            }

            override fun send(id: String, hash: String, requestId: String, back: (String, String) -> Unit) = off {
                val outcome = door.send(id, hash, requestId)
                val detail = door.lostDetail
                main.post { back(outcome, detail) }
            }

            override fun cancel(id: String, back: (String, String) -> Unit) = off {
                val outcome = door.cancel(id)
                val detail = door.lostDetail
                main.post { back(outcome, detail) }
            }

            override fun approve(id: String, hash: String, answer: String, back: (String, String) -> Unit) = off {
                val outcome = door.approve(id, hash, answer)
                val detail = door.lostDetail
                main.post { back(outcome, detail) }
            }

            override fun later(ms: Long, run: () -> Unit): () -> Unit {
                val r = Runnable { run() }
                main.postDelayed(r, ms)
                return { main.removeCallbacks(r) }
            }

            override fun toPage(message: String) = toPage(message)

            override fun openOnPage(kind: String, id: String) = openOnPage(kind, id)

            override fun fallback(id: String) = fallback(id)

            override fun alive() = !activity.isDestroyed

            override fun appsOpen() = apps.isOpen() || room.isOpen()

            override fun appsShut() {
                apps.shut()
                room.close()
            }

            override fun appsBlocked(on: Boolean) {
                apps.blocked = on
                room.blocked = on
            }

            override fun secure() = activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0

            override fun setSecure(on: Boolean) = with(activity.window) {
                if (on) addFlags(WindowManager.LayoutParams.FLAG_SECURE) else clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }

            override fun hideOverlays(on: Boolean): Boolean {
                if (Build.VERSION.SDK_INT < 31) return false
                activity.window.setHideOverlayWindows(on)
                return true
            }
        },
    )

    private fun off(run: () -> Unit) {
        if (!worker.isShutdown) worker.execute(run)
    }

    // The guards are on: MainActivity drops touches through other windows meanwhile.
    val up get() = machine.up

    // --- From the page (JS thread) ----------------------------------------------------------

    // 'opening', or 'invalid' (not a kind and an id).
    fun open(kind: String, id: String): String {
        if (!TrustMachine.valid(kind, id)) return "invalid"
        main.post { machine.begin(kind, id) }
        return "opening"
    }

    fun drawn(ticket: String) {
        main.post { machine.drawn(ticket) }
    }

    fun act(ticket: String, action: String, done: (String) -> Unit) {
        main.post { machine.act(ticket, action, done) }
    }

    fun close(kind: String, id: String) {
        main.post { machine.close(kind, id) }
    }

    fun newPage(): Int = machine.newPage()

    fun listen(page: Int, on: Boolean) = machine.listen(page, on)

    fun takePending(): String? = machine.takePending()

    // At once: a notification tapped meanwhile waits for the page that comes next. page null:
    // whichever page is there (MainActivity: a page started again, a fatal error).
    fun pageGone(page: Int? = null) {
        if (machine.leave(page)) main.post { machine.endPage() }
    }

    // --- From the activity (main thread) ----------------------------------------------------

    fun openFromNotice(id: String) = machine.openFromNotice(id)

    fun resumed(on: Boolean) = machine.resumed(on)

    fun focused(on: Boolean) = machine.focused(on)

    fun obscured() = machine.obscured()

    fun destroy() {
        machine.destroy()
        worker.shutdown()
    }
}
