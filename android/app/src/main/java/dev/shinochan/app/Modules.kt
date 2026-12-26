package dev.shinochan.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.Callback
import com.lynx.react.bridge.JavaOnlyMap
import com.lynx.react.bridge.ReadableArray
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

// What JS calls (NativeModules.<name>, wrapped by src/native/*.ts). Lynx makes these itself,
// from the class and the object given in MainActivity, and calls them on the JS thread: they
// only pass on.

class HostModule(context: Context, param: Any?) : LynxModule(context, param) {
    class Calls(val back: Back, val setBars: (dark: Boolean) -> Unit)

    private val calls = param as Calls

    @LynxMethod
    fun listenBack(on: Boolean) = calls.back.listen(on)

    @LynxMethod
    fun answerBack(id: Double, handled: Boolean) = calls.back.answer(id.toInt(), handled)

    @LynxMethod
    fun setBars(theme: String) = calls.setBars(theme == "dark")

    // The page went away (a reload): nobody answers until it listens again.
    override fun destroy() = calls.back.listen(false)
}

class KeepModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val keep = param as Keep

    @LynxMethod
    fun get(key: String): String? = keep.get(key)

    @LynxMethod
    fun set(key: String, value: String): Boolean = keep.set(key, value)

    @LynxMethod
    fun remove(key: String) = keep.remove(key)
}

class ClipModule(context: Context) : LynxModule(context) {
    @LynxMethod
    fun copy(text: String): Boolean {
        val board = mContext.getSystemService(ClipboardManager::class.java) ?: return false
        return try {
            board.setPrimaryClip(ClipData.newPlainText(null, text))
            true
        } catch (e: RuntimeException) {
            // Over what can be handed to another process (about 1 MB).
            false
        }
    }
}

class EarModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val ear = param as Ear

    @LynxMethod
    fun state(done: Callback) = ear.state { done.invoke(it) }

    @LynxMethod
    fun askPermission(done: Callback) = ear.askPermission { done.invoke(it) }

    @LynxMethod
    fun download(done: Callback) = ear.download { done.invoke(it) }

    @LynxMethod
    fun start(round: Double, locale: String) = ear.start(round.toInt(), locale)

    @LynxMethod
    fun stop() = ear.stop()

    @LynxMethod
    fun cancel() = ear.cancel()

    override fun destroy() = ear.cancel()
}

class PickModule(context: Context, param: Any?) : LynxModule(context, param) {
    class Pickers(val text: TextPicker, val image: ImagePicker)

    private val pickers = param as Pickers

    @LynxMethod
    fun pickText(done: Callback) = pickers.text.pick { done.invoke(it.name, it.text, it.refusal) }

    @LynxMethod
    fun pickImage(done: Callback) = pickers.image.pick { (image, refusal) ->
        done.invoke(
            image?.run {
                JavaOnlyMap().apply {
                    putString("name", name)
                    putInt("width", width)
                    putInt("height", height)
                    putString("base64", Base64.encodeToString(jpeg, Base64.NO_WRAP))
                }
            },
            refusal,
        )
    }
}

class NotifyModule(context: Context, param: Any?) : LynxModule(context, param) {
    class Calls(val registrar: Registrar, val ask: NotifyAsk)

    private val calls = param as Calls

    @LynxMethod
    fun status(done: Callback) = done.invoke(calls.registrar.status())

    // On: the phone's permission first (when it can show nothing, nothing is registered).
    @LynxMethod
    fun enable(on: Boolean, done: Callback) {
        val answer = { status: String, pc: String -> done.invoke(status, pc) }
        if (!on || !calls.registrar.supported) calls.registrar.enable(on, answer)
        else calls.ask.ask { calls.registrar.enable(true, answer) }
    }

    @LynxMethod
    fun register() = calls.registrar.register()

    @LynxMethod
    fun retry() = calls.registrar.retry()

    @LynxMethod
    fun pendingOpen(): String? = Front.takePending()

    @LynxMethod
    fun clearExcept(ids: ReadableArray) =
        Notices.clearExcept(mContext, (0 until ids.size()).map { ids.getString(it) }.toSet())
}

// The confirm screen of a mail she made ready (SendActivity.kt). The page only says which;
// the screen reads it from the PC, and sends it, itself.
class SendsModule(context: Context, param: Any?) : LynxModule(context, param) {
    class Calls(val open: (String) -> Boolean)

    private val calls = param as Calls

    // false: not an id.
    @LynxMethod
    fun open(id: String): Boolean = calls.open(id)
}

// The trust screen of the page (TrustHost.kt): the page says which screen it shows, draws the
// values the host gives it, and acts only with the ticket that came with them.
class TrustModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val host = param as TrustHost

    // This page's generation: a late destroy() of it does not stop a newer page listening.
    private val page = host.newPage()

    // 'opening' or 'invalid'.
    @LynxMethod
    fun open(kind: String, id: String): String = host.open(kind, id)

    @LynxMethod
    fun drawn(ticket: String) = host.drawn(ticket)

    @LynxMethod
    fun act(ticket: String, action: String, done: Callback) = host.act(ticket, action) { done.invoke(it) }

    @LynxMethod
    fun close(kind: String, id: String) = host.close(kind, id)

    @LynxMethod
    fun listen(on: Boolean) = host.listen(page, on)

    // "send/<id>": a notification's screen, tapped before the page was there.
    @LynxMethod
    fun pending(): String? = host.takePending()

    // The kinds this host draws ("approve,send"): the page says can.approve only when approve is here.
    @LynxMethod
    fun kinds(): String = TrustRules.kindsWire()

    // The page went away (a reload): its ticket goes with it.
    override fun destroy() = host.pageGone(page)
}

// 「しのの部屋」 (RoomHost.kt): the page only opens and closes it; the host connects and draws.
class RoomModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val host = param as RoomHost

    private val page = host.newPage()

    @LynxMethod
    fun open(theme: String) = host.open(page, theme)

    @LynxMethod
    fun close() = host.pageGone(page)

    // The page went away (a reload): the view goes with it.
    override fun destroy() = host.pageGone(page)
}

// The press of 「取り消す」 / 「戻す」 (R3): the page says which record, and the host asks the PC
// itself, with the confirm mark (SendDoor.undo, the only door that sets it). The PC's status and
// body go back to the page as they came. A mini-app has no way here.
class UndoHost(private val door: SendDoor) {
    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()

    fun press(id: String, done: (code: Int, body: String) -> Unit) {
        worker.execute {
            val (code, body) = door.undo(id)
            main.post { done(code, body) }
        }
    }
}

class UndoModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val host = param as UndoHost

    @LynxMethod
    fun press(id: String, done: Callback) = host.press(id) { code, body -> done.invoke(code.toDouble(), body) }
}

// The press of 「今日は続ける」 (R4): the page says which press (its requestId), and the host asks
// the PC itself, with the confirm mark (SendDoor.continueToday, the same door as the undo's).
// The PC's status and body go back to the page as they came. A mini-app has no way here.
class CostHost(private val door: SendDoor) {
    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()

    fun press(requestId: String, done: (code: Int, body: String) -> Unit) {
        worker.execute {
            val (code, body) = door.continueToday(requestId)
            main.post { done(code, body) }
        }
    }
}

class CostModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val host = param as CostHost

    @LynxMethod
    fun press(requestId: String, done: Callback) = host.press(requestId) { code, body -> done.invoke(code.toDouble(), body) }
}

// The answers of 承認待ち (R6): the page says which one and with which hash (or which items for
// a batch), and the host asks the PC itself, with the confirm mark (SendDoor.hold, holdBatch:
// the same door as the undo's). The PC's status and body go back to the page as they came.
// A mini-app has no way here.
class HoldHost(private val door: SendDoor) {
    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()

    fun answer(id: String, answer: String, hash: String, done: (code: Int, body: String) -> Unit) {
        worker.execute {
            val (code, body) = door.hold(id, answer, hash)
            main.post { done(code, body) }
        }
    }

    fun batch(answer: String, items: String, done: (code: Int, body: String) -> Unit) {
        worker.execute {
            val (code, body) = door.holdBatch(answer, items)
            main.post { done(code, body) }
        }
    }
}

class HoldModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val host = param as HoldHost

    @LynxMethod
    fun answer(id: String, answer: String, hash: String, done: Callback) =
        host.answer(id, answer, hash) { code, body -> done.invoke(code.toDouble(), body) }

    @LynxMethod
    fun batch(answer: String, items: String, done: Callback) =
        host.batch(answer, items) { code, body -> done.invoke(code.toDouble(), body) }
}

// The presses of 「止める」 / 「続ける」 on a job (J1): the page says which job and which press, and
// the host asks the PC itself, with the confirm mark (SendDoor.job, the same door as the undo's).
// The PC's status and body go back to the page as they came. A mini-app has no way here.
class JobHost(private val door: SendDoor) {
    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()

    fun press(id: String, what: String, done: (code: Int, body: String) -> Unit) {
        worker.execute {
            val (code, body) = door.job(id, what)
            main.post { done(code, body) }
        }
    }
}

class JobModule(context: Context, param: Any?) : LynxModule(context, param) {
    private val host = param as JobHost

    @LynxMethod
    fun press(id: String, what: String, done: Callback) =
        host.press(id, what) { code, body -> done.invoke(code.toDouble(), body) }
}

class AppsModule(context: Context, param: Any?) : LynxModule(context, param) {
    class Calls(val host: AppHost, val remind: RemindAsk)

    private val calls = param as Calls

    // This phone can open apps: its WebView is new enough.
    @LynxMethod
    fun can(): Boolean = AppView.supported(mContext)

    @LynxMethod
    fun open(id: String, theme: String, done: Callback) = calls.host.open(id, theme) { done.invoke(it) }

    @LynxMethod
    fun cancelOpen() = calls.host.cancelOpen()

    @LynxMethod
    fun confirmRemind(text: String, at: String, done: Callback) = calls.remind.ask(text, at) { done.invoke(it) }

    @LynxMethod
    fun answerSend(req: Double, result: String) = calls.host.answerSend(req.toInt(), result)

    // The page went away (a reload): the app it opened goes too.
    override fun destroy() = calls.host.close("page")
}
