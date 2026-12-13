package dev.shinochan.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice

// Reading aloud with the phone's speech engine, and only with a Japanese voice that is on
// the phone: one that needs the network would send the text away. All of it runs on the
// main thread; the engine's own calls come from elsewhere and are brought there.
class Mouth(private val context: Context, private val emit: (type: String, id: String) -> Unit) {
    private enum class Engine { NONE, STARTING, READY, FAILED }

    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)
    private var tts: TextToSpeech? = null
    private var engine = Engine.NONE
    private val waiting = mutableListOf<() -> Unit>()

    // What is being read and what comes after it: our name for it to the page's id. One that
    // is not in here any more (stopped) has no events.
    private val queue = LinkedHashMap<String, String>()
    private var count = 0

    private val speech = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

    // Others go on, quieter, while she speaks.
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(speech)
        .setOnAudioFocusChangeListener(
            { if (it == AudioManager.AUDIOFOCUS_LOSS || it == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) interrupted() },
            main,
        )
        .build()

    fun state(done: (String) -> Unit) = onMain {
        whenStarted {
            done(
                when {
                    engine != Engine.READY -> "unsupported"
                    voice() == null -> "no-voice"
                    else -> "ready"
                },
            )
        }
    }

    fun speak(id: String, text: String) = onMain {
        val key = "m${++count}"
        queue[key] = id
        whenStarted { if (key in queue) read(key, text) }
    }

    private fun read(key: String, text: String) {
        val voice = if (engine == Engine.READY) voice() else null
        if (voice == null || tts?.setVoice(voice) != TextToSpeech.SUCCESS) return over(key, "error")
        audio.requestAudioFocus(focus)
        if (tts?.speak(text, TextToSpeech.QUEUE_ADD, null, key) != TextToSpeech.SUCCESS) over(key, "error")
    }

    fun stop() = onMain(::silence)

    fun close() {
        silence()
        waiting.clear()
        tts?.shutdown()
        tts = null
        engine = Engine.NONE
    }

    private fun silence() {
        if (queue.isEmpty()) return
        queue.clear()
        tts?.stop()
        audio.abandonAudioFocusRequest(focus)
    }

    // Something else took the sound (a call): the page is told, unlike after its own stop.
    private fun interrupted() {
        val cut = queue.values.toList()
        silence()
        for (id in cut) emit("error", id)
    }

    private fun over(key: String, how: String) {
        val id = queue.remove(key) ?: return
        if (queue.isEmpty()) audio.abandonAudioFocusRequest(focus)
        emit(how, id)
    }

    // The one the phone's owner chose when it will do, else the best that will.
    private fun voice(): Voice? {
        val engine = tts ?: return null
        val all = try {
            engine.voices.orEmpty()
        } catch (e: RuntimeException) {
            // Android passes on whatever goes wrong inside the engine.
            return null
        }
        val own = all.filter { usable(it.locale.language, it.isNetworkConnectionRequired, it.features.orEmpty()) }
        val chosen = engine.defaultVoice?.name
        return own.find { it.name == chosen } ?: own.maxWithOrNull(compareBy({ it.quality }, { it.name }))
    }

    // The engine starts on the first use, and is tried again when that failed.
    private fun whenStarted(act: () -> Unit) {
        if (engine == Engine.READY) return act()
        waiting += act
        if (engine == Engine.STARTING) return
        engine = Engine.STARTING
        tts?.shutdown()
        tts = TextToSpeech(context.applicationContext) { status ->
            // Posted: a failure is told before the constructor has returned.
            main.post { started(status == TextToSpeech.SUCCESS) }
        }
    }

    private fun started(well: Boolean) {
        if (engine != Engine.STARTING) return
        engine = if (well) Engine.READY else Engine.FAILED
        if (well) {
            tts?.setAudioAttributes(speech)
            tts?.setOnUtteranceProgressListener(Progress())
        }
        val acts = waiting.toList()
        waiting.clear()
        for (act in acts) act()
    }

    private inner class Progress : UtteranceProgressListener() {
        override fun onStart(key: String) = onMain { queue[key]?.let { emit("start", it) } }

        override fun onDone(key: String) = onMain { over(key, "done") }

        @Deprecated("The engine calls the one with a code")
        override fun onError(key: String) = onMain { over(key, "error") }

        override fun onError(key: String, errorCode: Int) = onMain { over(key, "error") }
    }

    private fun onMain(act: () -> Unit) {
        main.post(act)
    }

    companion object {
        fun usable(language: String, needsNetwork: Boolean, features: Set<String>) =
            (language == "ja" || language == "jpn") &&
                !needsNetwork &&
                TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in features
    }
}
