package dev.shinochan.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.os.Handler
import android.os.Looper

// The connections behind <shino-room> (RoomElement.kt): one for each element that is there,
// and only while the app is in sight. The host connects (RoomDoor) and draws (RoomView); the
// page draws everything around the picture, from what it is told. The picture is kept in
// memory while shown, never written or logged. Main thread, but for read().
class RoomHost(private val door: RoomDoor) {
    private val main = Handler(Looper.getMainLooper())
    private val shown = mutableSetOf<Session>()
    private var inSight = false

    // One element's connection. said: the element's `state` event.
    inner class Session(
        private val view: RoomView,
        private val said: (state: String, words: String?) -> Unit,
    ) {
        private var watch: RoomDoor.Watch? = null

        // One retry by itself after a drop; given back once a connection has held (a ping).
        private var retried = false
        private var retry: Runnable? = null
        private var last: Pair<String, String?>? = null

        // The element is on the screen.
        fun attach() {
            shown.add(this)
            // Posted: the page is still being patched, and may not hear an event yet.
            main.post { resume() }
        }

        // The element is gone: nothing goes on for it.
        fun detach() {
            shown.remove(this)
            drop()
            view.clear()
            last = null
        }

        // The page asks for a new connection (the `attempt` prop).
        fun again() {
            if (this in shown && inSight) connect(fresh = true)
        }

        fun resume() {
            if (this in shown && inSight && watch == null) connect(fresh = true)
        }

        fun drop() {
            retry?.let { main.removeCallbacks(it) }
            retry = null
            watch?.cancel()
            watch = null
        }

        private fun say(state: String, words: String? = null) {
            val now = state to words
            if (now == last) return
            last = now
            said(state, words)
        }

        // Over the last picture it is "again", with nothing to show "connecting".
        private fun sayConnecting() = say(if (view.hasPicture()) "again" else "connecting")

        // A new connection with a thread of its own (a given up one may still be on its way out).
        private fun connect(fresh: Boolean) {
            drop()
            if (fresh) retried = false
            sayConnecting()
            val mine = door.watch()
            watch = mine
            Thread({ read(mine) }, "room").start()
        }

        // The reader thread: draws into a picture of its own, and hands it over at each frame.
        private fun read(mine: RoomDoor.Watch) {
            var back: Bitmap? = null
            var canvas: Canvas? = null
            var live = false
            val ended = try {
                mine.run { msg ->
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
                            view.show(whole) { !mine.cancelled }
                            if (!live) {
                                live = true
                                main.post { if (watch === mine) say("live") }
                            }
                        }
                        RoomMsg.Ping -> main.post { if (watch === mine) retried = false }
                        is RoomMsg.End -> Unit // RoomDoor's.
                    }
                }
            } catch (e: OutOfMemoryError) {
                mine.cancel()
                RoomDoor.Ended(RoomFault.LOST, false)
            } catch (e: RuntimeException) {
                mine.cancel()
                RoomDoor.Ended(RoomFault.LOST, false)
            }
            main.post { over(mine, ended) }
        }

        // A connection ended by itself (not one that was given up).
        private fun over(mine: RoomDoor.Watch, ended: RoomDoor.Ended) {
            if (watch !== mine) return
            watch = null
            if (ended.up && ended.fault == RoomFault.LOST && !retried) {
                retried = true
                sayConnecting()
                retry = Runnable { connect(fresh = false) }.also { main.postDelayed(it, RETRY_MS) }
            } else {
                view.clear()
                say("failed", ended.fault.words)
            }
        }
    }

    // The app is out of sight / back in sight.
    fun stop() {
        inSight = false
        shown.forEach { it.drop() }
    }

    fun start() {
        inSight = true
        shown.forEach { it.resume() }
    }

    private companion object {
        const val RETRY_MS = 2_000L
    }
}
