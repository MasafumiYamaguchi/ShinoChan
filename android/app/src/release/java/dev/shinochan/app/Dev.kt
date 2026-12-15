package dev.shinochan.app

import android.content.Context
import android.content.Intent
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder

// A release build has nothing of src/debug's: it only ever shows the packed page.
@Suppress("UNUSED_PARAMETER")
object Dev {
    fun beforeEngine() = Unit
    fun afterEngine() = Unit
    fun url(intent: Intent): String? = null
    fun load(builder: LynxViewBuilder) = Unit
    fun watch(view: LynxView) = Unit
    fun app(context: Context, intent: Intent): Pair<String, String>? = null
}
