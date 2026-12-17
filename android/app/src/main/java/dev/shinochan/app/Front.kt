package dev.shinochan.app

import android.content.Context

// The app's screen while it is in front (onStart to onStop), and the notice whose notification
// started it, until the page takes it (ShinoNotify.pendingOpen).
object Front {
    @Volatile
    var activity: MainActivity? = null

    @Volatile
    var pendingOpen: String? = null

    fun takePending(): String? = synchronized(this) { pendingOpen.also { pendingOpen = null } }
}

// Notices as the phone shows them: in the app when it is in front, as notifications if not.
class PhoneOutput(context: Context) : NoticeOutput {
    private val context = context.applicationContext

    override fun inFront() = Front.activity != null

    override fun canShow() = Notices.allowed(context)

    override fun passToApp(id: String) {
        Front.activity?.let { it.runOnUiThread { it.noticeCame(id) } }
    }

    override fun show(notice: Notice) = Notices.show(context, notice.id, Looks.of(notice), Looks.sendOf(notice))

    override fun showContentless(signal: Signal) =
        Notices.show(context, signal.id, Looks.contentless(signal), Looks.sendOf(signal))
}

// The parts notifications need, one of each for the app (the page and FCM's service share them).
class NotifyParts(context: Context) {
    val keep = Keep(context)
    val registrar = Registrar(AndroidPushPhone(context, keep), PushDoor(HttpService.client))
    val fetcher = NoticeFetcher(HttpService.client, { Link.of(keep) }, PhoneOutput(context), { registrar.enabled })
}
