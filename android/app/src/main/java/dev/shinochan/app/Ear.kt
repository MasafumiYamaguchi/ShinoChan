package dev.shinochan.app

import android.Manifest.permission.RECORD_AUDIO
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.ModelDownloadListener
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.annotation.RequiresApi
import androidx.lifecycle.Lifecycle

// Dictation with Android's on-device recognizer, and with nothing else: raw voice must not
// leave the phone. So there is no fallback to SpeechRecognizer.createSpeechRecognizer, which
// may send it to a server: a phone without the on-device one is 'unsupported'.
// The words are never logged. All of it runs on the main thread, as the recognizer wants.
class Ear(private val activity: ComponentActivity, private val emit: (type: String, round: Int, value: Any?) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val prefs = activity.getSharedPreferences("ear", Context.MODE_PRIVATE)
    private var recognizer: SpeechRecognizer? = null
    private var dictation: Dictation? = null

    private var answer: ((String) -> Unit)? = null
    private var askedAt = 0L
    private val permission = activity.registerForActivityResult(RequestPermission(), ::answered)

    fun state(done: (String) -> Unit) = onMain {
        when {
            !onDevice() -> done("unsupported")
            !allowed() -> done(if (prefs.getBoolean(REFUSED, false) && !canAskAgain()) "denied" else "ask")
            // Before Android 13 one cannot ask: start() says it when the model is missing.
            Build.VERSION.SDK_INT < 33 -> done("ready")
            else -> model(done)
        }
    }

    fun askPermission(done: (String) -> Unit) = onMain {
        if (!onDevice() || allowed() || answer != null) return@onMain state(done)
        answer = done
        askedAt = SystemClock.elapsedRealtime()
        permission.launch(RECORD_AUDIO)
    }

    private fun answered(granted: Boolean) {
        // Android does not say "refused for good". But then it shows no dialog, so the no is
        // there at once; and after a first no, canAskAgain() is true until the second.
        val noDialog = SystemClock.elapsedRealtime() - askedAt < NO_DIALOG_MS
        val refused = !granted && (canAskAgain() || noDialog || prefs.getBoolean(REFUSED, false))
        prefs.edit().putBoolean(REFUSED, refused).apply()
        answer?.let(::state)
        answer = null
    }

    fun download(done: (Boolean) -> Unit) = onMain {
        if (Build.VERSION.SDK_INT < 33 || !onDevice()) done(false) else fetchModel(once(done))
    }

    fun start(round: Int, locale: String) = onMain {
        // One at a time: the one before ends first.
        finish { end() }
        val mine = Dictation(SystemClock::elapsedRealtime) { type, value -> emit(type, round, value) }
        // Asked for too late (an answer that came after the app was left): the microphone never
        // opens out of sight.
        if (!activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return@onMain mine.error("background")
        if (!onDevice()) return@onMain mine.error("unsupported")
        if (!allowed()) return@onMain mine.error("denied")
        dictation = mine
        val listener = Listener(mine)
        recognizer = onDeviceRecognizer().apply {
            setRecognitionListener(listener)
            startListening(request(locale))
        }
        // Android 12 says nothing to us when the recognizer it names cannot be reached.
        main.postDelayed({ if (dictation === mine && !listener.answered) finish { error("timeout") } }, PATIENCE_MS)
    }

    fun stop() = onMain {
        val mine = dictation ?: return@onMain
        mine.stopping()
        recognizer?.stopListening()
        // A recognizer that never answers would leave the page waiting.
        main.postDelayed({ if (dictation === mine) finish { error("timeout") } }, PATIENCE_MS)
    }

    fun cancel() = onMain { finish { end() } }

    // Lets go of the microphone, then says how it ended.
    private fun finish(how: Dictation.() -> Unit) {
        val ended = dictation
        recognizer?.destroy()
        recognizer = null
        dictation = null
        ended?.how()
    }

    private inner class Listener(private val mine: Dictation) : RecognitionListener {
        var answered = false
            private set

        // A call that was on its way when this dictation ended must not end the next one.
        private fun live(act: () -> Unit) {
            answered = true
            if (dictation === mine) act()
        }

        override fun onPartialResults(results: Bundle?) = live { mine.heard(words(results)) }
        override fun onRmsChanged(rmsdB: Float) = live { mine.level(rmsdB) }
        override fun onResults(results: Bundle?) = live { finish { result(words(results)) } }
        override fun onError(error: Int) = live { finish { error(errorCode(error)) } }
        override fun onReadyForSpeech(params: Bundle?) = live {}
        override fun onBeginningOfSpeech() = live {}
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }

    private fun words(results: Bundle?) =
        results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()

    private fun onDevice() =
        Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(activity)

    @RequiresApi(31)
    private fun onDeviceRecognizer() = SpeechRecognizer.createOnDeviceSpeechRecognizer(activity)

    private fun request(locale: String) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)

    private fun allowed() = activity.checkSelfPermission(RECORD_AUDIO) == PERMISSION_GRANTED

    private fun canAskAgain() = activity.shouldShowRequestPermissionRationale(RECORD_AUDIO)

    @RequiresApi(33)
    private fun model(done: (String) -> Unit) {
        val asked = onDeviceRecognizer()
        val say = once<String> {
            asked.destroy()
            done(it)
        }
        asked.checkRecognitionSupport(
            request(JAPANESE),
            activity.mainExecutor,
            object : RecognitionSupportCallback {
                override fun onSupportResult(support: RecognitionSupport) = say(
                    modelState(
                        support.installedOnDeviceLanguages,
                        support.supportedOnDeviceLanguages + support.pendingOnDeviceLanguages,
                    ),
                )

                // One that can never tell: start() will. Anything else may pass.
                override fun onError(error: Int) =
                    say(if (error == SpeechRecognizer.ERROR_CANNOT_CHECK_SUPPORT) "ready" else "unknown")
            },
        )
        main.postDelayed({ say("unknown") }, PATIENCE_MS)
    }

    @RequiresApi(33)
    private fun fetchModel(say: (Boolean) -> Unit) {
        val asked = onDeviceRecognizer()
        if (Build.VERSION.SDK_INT >= 34) {
            asked.triggerModelDownload(
                request(JAPANESE),
                activity.mainExecutor,
                object : ModelDownloadListener {
                    override fun onProgress(completedPercent: Int) = say(true)
                    override fun onScheduled() = say(true)
                    override fun onSuccess() = say(true)
                    override fun onError(error: Int) = say(false)
                },
            )
        } else {
            asked.triggerModelDownload(request(JAPANESE))
        }
        // The phone may ask its owner first, so silence is a yes. The connection stays open
        // for a while: closing it at once could take the request back.
        main.postDelayed({ say(true) }, PATIENCE_MS)
        main.postDelayed({ asked.destroy() }, DOWNLOAD_HOLD_MS)
    }

    private fun <T> once(act: (T) -> Unit): (T) -> Unit {
        var done = false
        return {
            if (!done) {
                done = true
                act(it)
            }
        }
    }

    private fun onMain(act: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) act() else main.post(act)
    }

    companion object {
        private const val JAPANESE = "ja-JP"
        private const val REFUSED = "refused"
        private const val NO_DIALOG_MS = 400L
        private const val PATIENCE_MS = 5_000L
        private const val DOWNLOAD_HOLD_MS = 60_000L

        fun modelState(installed: List<String>, possible: List<String>): String {
            val japanese = { tag: String -> tag.lowercase().split('-', '_').first() == "ja" }
            return when {
                installed.any(japanese) -> "ready"
                possible.any(japanese) -> "no-model"
                else -> "unsupported"
            }
        }

        // The page's codes (src/native/ear.ts, EarError); any other error by its number.
        fun errorCode(error: Int) = when (error) {
            SpeechRecognizer.ERROR_NO_MATCH -> "nothing-heard"
            SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "denied"
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
            SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> "too-many"
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "no-model"
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED -> "unsupported"
            else -> "error-$error"
        }
    }
}
