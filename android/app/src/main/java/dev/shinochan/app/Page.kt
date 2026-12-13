package dev.shinochan.app

import android.content.Context
import android.graphics.Typeface
import com.lynx.tasm.behavior.LynxContext
import com.lynx.tasm.fontface.FontFace
import com.lynx.tasm.loader.LynxFontFaceLoader

// The page packed in the APK (packPage in build.gradle.kts).
object Page {
    private const val ROOT = "lynx"
    const val BUNDLE = "main.lynx.bundle"
    private val FONT = Regex("""(?:webpack://)?/(static/font/[\w.-]+\.ttf)""")

    fun read(context: Context): ByteArray =
        context.assets.open("$ROOT/$BUNDLE").use { it.readBytes() }

    // Where a font of the page is in the assets. A build has no server to name in the fonts'
    // addresses, so they are "webpack:///static/font/x.ttf". null for anything else.
    fun fontAsset(src: String): String? = FONT.matchEntire(src)?.let { "$ROOT/${it.groupValues[1]}" }

    class Fonts : LynxFontFaceLoader.Loader() {
        override fun onLoadFontFace(context: LynxContext, type: FontFace.TYPE, src: String): Typeface? {
            val asset = fontAsset(src) ?: return super.onLoadFontFace(context, type, src)
            return Typeface.createFromAsset(context.applicationContext.assets, asset)
        }
    }
}
