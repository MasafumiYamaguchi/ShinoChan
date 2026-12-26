package dev.shinochan.app

import android.content.Context
import android.graphics.Typeface
import com.lynx.tasm.behavior.LynxContext
import com.lynx.tasm.behavior.shadow.text.TypefaceCache
import com.lynx.tasm.fontface.FontFace
import com.lynx.tasm.loader.LynxFontFaceLoader

// The page packed in the APK (packPage in build.gradle.kts).
object Page {
    private const val ROOT = "lynx"
    const val BUNDLE = "main.lynx.bundle"
    private const val FONTS = "static/font"
    private val WEIGHTS = mapOf("400" to "Regular", "500" to "Medium", "700" to "Bold", "800" to "ExtraBold")
    private val FONT = Regex("""(?:webpack://)?/(static/font/[\w.-]+\.ttf)""")

    fun read(context: Context): ByteArray =
        context.assets.open("$ROOT/$BUNDLE").use { it.readBytes() }

    // Where a font of the page is in the assets. A build has no server to name in the fonts'
    // addresses, so they are "webpack:///static/font/x.ttf". null for anything else.
    fun fontAsset(src: String): String? = FONT.matchEntire(src)?.let { "$ROOT/${it.groupValues[1]}" }

    // The file of one of the page's families (src/styles/fonts.css: "ShinoRounded-400").
    fun fontFile(family: String, files: List<String>): String? =
        WEIGHTS[family.removePrefix("ShinoRounded-")]?.let { weight -> files.find { "-$weight." in it } }

    // Lynx loads a page's fonts in the background. Its texts are drawn again when one arrives;
    // its text boxes are not, and kept the phone's font after most starts. With this it has
    // the packed ones the moment it asks. A font that cannot be read is the phone's font, not
    // a stop: Lynx asks while it lays the text out, and does not catch.
    fun fontsAtOnce(context: Context) {
        val assets = context.assets
        val files = runCatching { assets.list("$ROOT/$FONTS") }.getOrNull().orEmpty().toList()
        TypefaceCache.addLazyProvider { family, _ ->
            fontFile(family, files)?.let {
                runCatching { Typeface.createFromAsset(assets, "$ROOT/$FONTS/$it") }.getOrNull()
            }
        }
    }

    // One of the packed fonts, for a view of the host's own that looks as the page does.
    fun font(context: Context, family: String): Typeface? {
        val assets = context.assets
        val files = runCatching { assets.list("$ROOT/$FONTS") }.getOrNull().orEmpty().toList()
        return fontFile(family, files)?.let {
            runCatching { Typeface.createFromAsset(assets, "$ROOT/$FONTS/$it") }.getOrNull()
        }
    }

    class Fonts : LynxFontFaceLoader.Loader() {
        override fun onLoadFontFace(context: LynxContext, type: FontFace.TYPE, src: String): Typeface? {
            val asset = fontAsset(src) ?: return super.onLoadFontFace(context, type, src)
            return Typeface.createFromAsset(context.applicationContext.assets, asset)
        }
    }
}
