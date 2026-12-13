package dev.shinochan.app

import android.content.res.Configuration
import android.os.Bundle
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder
import com.lynx.tasm.TemplateData
import com.lynx.xelement.XElementBehaviors

// One screen: the page, drawn under the system bars.
class MainActivity : ComponentActivity() {
    private lateinit var view: LynxView
    private lateinit var ear: Ear
    private lateinit var mouth: Mouth
    private var props: HostProps? = null

    // The page's own theme, once it said so (ShinoHost.setBars).
    private var pageDark: Boolean? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        drawUnderBars()

        val back = Back(ask = { id -> send("shinoBack", id) }, leave = { moveTaskToBack(true) })
        onBackPressedDispatcher.addCallback(this) { back.pressed() }
        // These two get answers from another screen, and must say so before onStart.
        ear = Ear(this) { type, value -> if (value == null) send("shinoEar", type) else send("shinoEar", type, value) }
        val picker = TextPicker(this)
        mouth = Mouth(this) { type, id -> send("shinoMouth", type, id) }

        val devUrl = Dev.url(intent)
        view = LynxViewBuilder().apply {
            addBehaviors(XElementBehaviors().create())
            setFontLoader(Page.Fonts())
            registerModule("ShinoHost", HostModule::class.java, HostModule.Calls(back, ::setBars))
            registerModule("ShinoKeep", KeepModule::class.java, Keep(applicationContext))
            registerModule("ShinoClip", ClipModule::class.java)
            registerModule("ShinoEar", EarModule::class.java, ear)
            registerModule("ShinoMouth", MouthModule::class.java, mouth)
            registerModule("ShinoPick", PickModule::class.java, picker)
            if (devUrl != null) Dev.load(this)
        }.build(this)
        Dev.watch(view)
        setContentView(
            FrameLayout(this).apply {
                addView(view, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            },
        )

        // The page starts with the first insets, so that its first frame has them.
        ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
            val bars = insets.getInsetsIgnoringVisibility(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val first = props == null
            show(HostProps.of(bars.top, bars.bottom, resources.displayMetrics.density, phoneDark()))
            if (first) open(devUrl)
            insets
        }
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
    }

    override fun onStop() {
        // The microphone is never on while the app is out of sight.
        ear.cancel()
        view.onEnterBackground()
        super.onStop()
    }

    override fun onDestroy() {
        mouth.close()
        view.destroy()
        super.onDestroy()
    }
}
