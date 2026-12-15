package dev.shinochan.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

// Only in debug builds: a signal as FCM would bring it, sent by hand (src/debug/AndroidManifest.xml).
// The same path from there on: the notice is taken from the PC and shown.
class DebugNotice : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val data = mapOf(
            "v" to (intent.getStringExtra("v") ?: "1"),
            "k" to (intent.getStringExtra("k") ?: ""),
            "id" to (intent.getStringExtra("id") ?: ""),
        )
        val signal = Signal.of(data)
        if (signal == null) {
            Log.w(TAG, "dropped: not a signal")
            return
        }
        val done = goAsync()
        Thread {
            try {
                val taken = App.notify(context).fetcher.handle(signal)
                Log.i(TAG, "${signal.kind}: ${taken::class.simpleName}")
            } finally {
                done.finish()
            }
        }.start()
    }

    private companion object {
        const val TAG = "ShinoNotice"
    }
}
