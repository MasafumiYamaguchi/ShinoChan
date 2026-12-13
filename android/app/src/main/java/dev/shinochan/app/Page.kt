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
    private val FONT = Regex("""static/font/[\w.-]+\.ttf""")

    fun read(context: Context): ByteArray =
        context.assets.open("$ROOT/$BUNDLE").use { it.readBytes() }

    // Where a font of the page is in the assets: the bundle names it "/static/font/x.ttf".
    // null for anything else.
    fun fontAsset(src: String): String? {
        val path = src.removePrefix("/")
        return if (FONT.matches(path)) "$ROOT/$path" else null
    }

    class Fonts : LynxFontFaceLoader.Loader() {
        override fun onLoadFontFace(context: LynxContext, type: FontFace.TYPE, src: String): Typeface? {
            val asset = fontAsset(src) ?: return super.onLoadFontFace(context, type, src)
            return Typeface.createFromAsset(context.applicationContext.assets, asset)
        }
    }
}
