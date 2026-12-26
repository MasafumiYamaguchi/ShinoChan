package dev.shinochan.app

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.tasm.LynxError
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder
import com.lynx.tasm.LynxViewClient
import com.lynx.tasm.TemplateData
import com.lynx.xelement.XElementBehaviors

// One screen: the page, drawn under the system bars.
class MainActivity : ComponentActivity() {
    private lateinit var view: LynxView
    private lateinit var ear: Ear
    private lateinit var apps: AppHost
    private lateinit var room: RoomHost

    // Which of the boxes over the page hide it from accessibility.
    private var appCovers = false
    private var roomCovers = false
    private lateinit var trust: TrustHost
    private var props: HostProps? = null
    private var keyboard = false

    // The page's own theme, once it said so (ShinoHost.setBars).
    private var pageDark: Boolean? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        drawUnderBars()

        val back = Back(ask = { id -> send("shinoBack", id) }, leave = { moveTaskToBack(true) })
        onBackPressedDispatcher.addCallback(this) { back.pressed() }
        // These get answers from another screen, and must say so before onStart.
        ear = Ear(this) { type, round, value ->
            if (value == null) send("shinoEar", type, round) else send("shinoEar", type, round, value)
        }
        val pickers = PickModule.Pickers(TextPicker(this), ImagePicker(this))
        val notify = App.notify(this)
        val ask = NotifyAsk(this)
        // Started by tapping a notification: the page takes the notice once it is there.
        if (savedInstanceState == null) noticeOf(intent)?.let { Front.pendingOpen = it }

        val devUrl = Dev.url(intent)
        val root = FrameLayout(this)
        // Added after the page's back: while an app is open, back closes it first.
        apps = AppHost(
            this,
            root,
            AppDoor(HttpService.client) { Link.of(notify.keep) },
            toPage = { event, args -> send(event, *args) },
            cover = { on ->
                appCovers = on
                covered()
            },
        )
        // After the apps' back too: only one of the two is ever open.
        room = RoomHost(
            this,
            root,
            RoomDoor(HttpService.client) { Link.of(notify.keep) },
            appsShut = apps::giveWay,
            cover = { on ->
                roomCovers = on
                covered()
            },
        )
        apps.beforeShow = room::close
        val remind = RemindAsk(this)
        val sendDoor = SendDoor(HttpService.client) { Link.of(notify.keep) }
        trust = TrustHost(
            this,
            sendDoor,
            apps,
            room,
            toPage = { message -> send("shinoTrust", message) },
            openOnPage = { kind, id -> runOnUiThread { if (props != null) send("shinoOpenTrust", kind, id) } },
            fallback = { id -> runOnUiThread { if (!isFinishing) startActivity(SendActivity.intent(this, id)) } },
        )
        // Started by tapping a send's notification: its trust screen, once the page is there.
        if (savedInstanceState == null) trustOf(intent)?.let { trust.openFromNotice(it) }
        view = LynxViewBuilder().apply {
            val own = TextBoxes.behaviors
            addBehaviors(XElementBehaviors().create().filter { x -> own.none { it.name == x.name } } + own)
            setFontLoader(Page.Fonts())
            registerModule("ShinoHost", HostModule::class.java, HostModule.Calls(back, ::setBars))
            registerModule("ShinoKeep", KeepModule::class.java, notify.keep)
            registerModule("ShinoClip", ClipModule::class.java)
            registerModule("ShinoEar", EarModule::class.java, ear)
            registerModule("ShinoPick", PickModule::class.java, pickers)
            registerModule("ShinoNotify", NotifyModule::class.java, NotifyModule.Calls(notify.registrar, ask))
            registerModule("ShinoApps", AppsModule::class.java, AppsModule.Calls(apps, remind))
            registerModule("ShinoRoom", RoomModule::class.java, room)
            registerModule("ShinoSends", SendsModule::class.java, SendsModule.Calls(::openSend))
            registerModule("ShinoTrust", TrustModule::class.java, trust)
            registerModule("ShinoUndo", UndoModule::class.java, UndoHost(sendDoor))
            registerModule("ShinoCost", CostModule::class.java, CostHost(sendDoor))
            registerModule("ShinoHold", HoldModule::class.java, HoldHost(sendDoor))
            registerModule("ShinoJob", JobModule::class.java, JobHost(sendDoor))
            if (devUrl != null) Dev.load(this)
        }.build(this)
        // With a real keyboard attached Android would grey the whole page as "focused".
        view.defaultFocusHighlightEnabled = false
        // A page that starts again or stops: no ticket of the trust screen it had is good.
        view.addLynxViewClient(
            object : LynxViewClient() {
                override fun onPageStart(url: String?) = trust.pageGone()

                override fun onReceivedError(error: LynxError?) {
                    if (error?.isFatal == true) trust.pageGone()
                }
            },
        )
        Dev.watch(view)
        setContentView(
            root.apply {
                addView(view, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            },
        )

        // The page starts with the first insets, so that its first frame has them.
        ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
            val bars = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            keyboardMoved(insets.isVisible(WindowInsetsCompat.Type.ime()))
            val first = props == null
            show(HostProps.of(bars.top, bars.bottom, resources.displayMetrics.density, phoneDark()))
            if (first) {
                open(devUrl)
                Dev.app(this, intent)?.let { (name, html) ->
                    apps.openLocal(name, html, if (phoneDark()) "dark" else "light")
                }
            }
            insets
        }
    }

    private fun covered() {
        view.importantForAccessibility =
            if (appCovers || roomCovers) View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
    }

    // A box whose keyboard was put away keeps its focus, and Android may bring the keyboard
    // back for it, as after another app was in front. So it lets go together with the keyboard.
    private fun keyboardMoved(shown: Boolean) {
        if (keyboard && !shown) view.findFocus()?.clearFocus()
        keyboard = shown
    }

    private fun open(devUrl: String?) {
        if (devUrl != null) view.renderTemplateUrl(devUrl, TemplateData.empty())
        else view.renderTemplateWithBaseUrl(Page.read(this), TemplateData.empty(), Page.BUNDLE)
    }

    private fun show(next: HostProps) {
        if (next == props) return
        props = next
        view.updateGlobalProps(next.toMap())
    }

    private fun send(event: String, vararg args: Any) =
        view.sendGlobalEvent(event, JavaOnlyArray.of(*args))

    // The page asked for a mail's confirm screen. Any thread.
    private fun openSend(id: String): Boolean {
        if (!SendRules.ID.matches(id)) return false
        runOnUiThread { if (!isFinishing) startActivity(SendActivity.intent(this, id)) }
        return true
    }

    // A notification was tapped while the app was running.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        trustOf(intent)?.let { return trust.openFromNotice(it) }
        val id = noticeOf(intent) ?: return
        if (props != null) send("shinoOpenNotice", id) else Front.pendingOpen = id
    }

    // A notice came while the app was in front (PhoneOutput): the page shows it.
    fun noticeCame(id: String) {
        if (props != null) send("shinoNotice", id)
    }

    // Not when the app is opened again from the recent apps: that intent is the old one.
    private fun noticeOf(intent: Intent?): String? =
        intent?.takeIf { it.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0 }
            ?.getStringExtra(NOTICE)?.takeIf(Signal::isId)

    // A send's notification, through TrustRelay: the send's id. Only with this process's pass
    // (another app can start this activity with any extra; an intent from before the process
    // started again has an old one).
    private fun trustOf(intent: Intent?): String? =
        intent?.takeIf { it.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0 }
            ?.takeIf { TrustPass.ok(it.getStringExtra(TRUST_PASS)) }
            ?.getStringExtra(TRUST)?.takeIf { SendRules.ID.matches(it) }

    // While a trust screen is up, a touch through any window over the app, whole or in part,
    // goes nowhere: what the page had of the gesture is cancelled, and the page is told.
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (!::trust.isInitialized || !trust.up || !TouchRules.obscured(ev.flags)) return super.dispatchTouchEvent(ev)
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) trust.obscured()
        val cancel = MotionEvent.obtain(ev).apply { action = MotionEvent.ACTION_CANCEL }
        super.dispatchTouchEvent(cancel)
        cancel.recycle()
        return true
    }

    override fun onResume() {
        super.onResume()
        trust.resumed(true)
    }

    override fun onPause() {
        trust.resumed(false)
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        trust.focused(hasFocus)
    }

    // For the page to stop asking the PC while nobody looks. Before there is a page nobody
    // needs to know.
    private fun shown(on: Boolean) {
        if (props != null) send("shinoShown", on)
    }

    private fun phoneDark() =
        resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    private fun drawUnderBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION") // Needed before Android 15, where the bars are clear anyway.
        window.run {
            statusBarColor = 0
            navigationBarColor = 0
            isNavigationBarContrastEnforced = false
        }
        paintBars()
    }

    private fun setBars(dark: Boolean) = runOnUiThread {
        pageDark = dark
        paintBars()
    }

    private fun paintBars() = WindowCompat.getInsetsController(window, window.decorView).run {
        val dark = pageDark ?: phoneDark()
        isAppearanceLightStatusBars = !dark
        isAppearanceLightNavigationBars = !dark
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        window.setBackgroundDrawableResource(R.color.bg)
        props?.let { show(it.copy(dark = phoneDark())) }
        paintBars()
    }

    override fun onStart() {
        super.onStart()
        view.onEnterForeground()
        Front.activity = this
        room.start()
        shown(true)
    }

    override fun onStop() {
        // The microphone is never on while the app is out of sight.
        ear.cancel()
        // Her room is not watched out of sight.
        room.stop()
        if (Front.activity === this) Front.activity = null
        shown(false)
        view.onEnterBackground()
        super.onStop()
    }

    override fun onDestroy() {
        trust.destroy()
        room.close()
        apps.destroy()
        view.destroy()
        super.onDestroy()
    }

    companion object {
        // The extra of a notification's intent: its notice's id.
        const val NOTICE = "notice"

        // The extra of a send's notification: the send's id (its trust screen opens).
        const val TRUST = "trust"

        // TrustRelay's pass for TRUST (TrustPass).
        const val TRUST_PASS = "trustPass"
    }
}
