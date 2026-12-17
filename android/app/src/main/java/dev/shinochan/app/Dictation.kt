package dev.shinochan.app

// One dictation's events: from what the recognizer calls to what src/native/ear.ts promises
// (one 'final' or 'error', then one 'end', then nothing). No Android in here.
class Dictation(private val now: () -> Long, private val emit: (type: String, value: Any?) -> Unit) {
    private var partial = ""
    private var stopping = false
    private var over = false
    private var lastLevel: Long? = null

    fun heard(text: String?) {
        if (over || text.isNullOrBlank() || text == partial) return
        partial = text
        emit("partial", text)
    }

    // About -2 (silence) to 10 dB, as Android's recognizers report it.
    fun level(rms: Float) {
        val at = now()
        if (over || lastLevel?.let { at - it < LEVEL_EVERY_MS } == true) return
        lastLevel = at
        emit("level", ((rms + 2) / 12).coerceIn(0f, 1f).toDouble())
    }

    fun stopping() {
        stopping = true
    }

    fun result(text: String?) {
        if (over) return
        // Some recognizers give an empty result after good partial ones.
        val words = if (text.isNullOrBlank()) partial else text
        if (words.isBlank()) return error("nothing-heard")
        emit("final", words)
        end()
    }

    fun error(code: String) {
        if (over) return
        // Stopped by hand, or fell silent: what was understood so far is the text.
        if (partial.isNotBlank() && (stopping || code == "nothing-heard" || code == "no-speech")) return result(partial)
        emit("error", code)
        end()
    }

    fun end() {
        if (over) return
        over = true
        emit("end", null)
    }

    private companion object {
        const val LEVEL_EVERY_MS = 100
    }
}
