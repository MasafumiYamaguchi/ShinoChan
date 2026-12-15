package dev.shinochan.app

import android.Manifest.permission.POST_NOTIFICATIONS
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission

// Asks the phone to let the app show notifications: when they are turned on in the settings,
// and never before. Where it will not ask again (or, before Android 13, they were turned off
// there), the phone's own page for the app's notifications opens instead.
class NotifyAsk(private val activity: ComponentActivity) {
    private var answer: (() -> Unit)? = null
    private var askedAt = 0L

    // Registered before onStart, as the answer may come to a new activity.
    private val permission = activity.registerForActivityResult(RequestPermission()) { granted ->
        // No dialog: the no came at once. Then only the phone's settings can change it.
        if (!granted && SystemClock.elapsedRealtime() - askedAt < NO_DIALOG_MS) openSettings()
        answer?.invoke()
        answer = null
    }

    // done when there is an answer (on the main thread).
    fun ask(done: () -> Unit) = activity.runOnUiThread {
        when {
            Notices.allowed(activity) -> done()
            Build.VERSION.SDK_INT < 33 -> {
                openSettings()
                done()
            }
            answer != null -> done()
            else -> {
                answer = done
                askedAt = SystemClock.elapsedRealtime()
                permission.launch(POST_NOTIFICATIONS)
            }
        }
    }

    private fun openSettings() {
        activity.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName),
        )
    }

    private companion object {
        const val NO_DIALOG_MS = 300L
    }
}
