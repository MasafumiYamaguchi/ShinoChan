package dev.shinochan.app

import org.json.JSONObject

// Where the PC is, as typed: the same rule as src/door/address.ts parsePlace (both are tested
// against src/__tests__/places.json). Returns the base URL, or null when it is not one. Always
// https, except for this very device (a stand-in server behind `adb reverse`).
object Place {
    private val FORM = Regex("""^(?:(https?)://)?([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?/*$""", RegexOption.IGNORE_CASE)

    fun parse(typed: String): String? {
        val m = FORM.matchEntire(typed.trim()) ?: return null
        val host = m.groupValues[2].lowercase()
        val here = host == "127.0.0.1" || host == "localhost"
        val scheme = m.groupValues[1].lowercase().ifEmpty { "https" }
        if (scheme == "http" && !here) return null
        if (!here && !host.contains('.')) return null
        val port = m.groupValues[3]
        if (port.isNotEmpty() && port.toInt() > 65535) return null
        return "$scheme://$host" + if (port.isNotEmpty()) ":${port.toInt()}" else ""
    }
}

// The PC this phone is paired with: what src/state/link.ts keeps under "door".
data class Link(val base: String, val token: String) {
    companion object {
        const val KEPT = "door"

        fun read(kept: String?): Link? {
            if (kept == null) return null
            return try {
                val o = JSONObject(kept)
                val base = Place.parse(o.optString("place")) ?: return null
                val token = o.optString("token")
                if (token.isEmpty()) null else Link(base, token)
            } catch (e: org.json.JSONException) {
                null
            }
        }

        fun of(keep: Keep): Link? = read(keep.get(KEPT))
    }
}
