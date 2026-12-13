package dev.shinochan.app

import kotlin.math.roundToInt

// What the page knows about its host (src/native/host.ts).
data class HostProps(val top: Int, val bottom: Int, val dark: Boolean) {
    fun toMap(): Map<String, Any> = mapOf(
        "host" to "shinochan",
        "hostVersion" to BuildConfig.VERSION_NAME,
        "safeAreaTop" to top,
        "safeAreaBottom" to bottom,
        "theme" to if (dark) "dark" else "light",
    )

    companion object {
        // From insets in the screen's pixels. A Lynx px is a dp.
        fun of(top: Int, bottom: Int, density: Float, dark: Boolean) =
            HostProps((top / density).roundToInt(), (bottom / density).roundToInt(), dark)
    }
}
