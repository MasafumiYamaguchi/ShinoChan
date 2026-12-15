package dev.shinochan.app

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

// Where FCM wakes the app. Not exported: only Google Play services reaches it.
class PushService : FirebaseMessagingService() {
    // On FCM's own thread, which may wait for the PC (NoticeFetcher).
    override fun onMessageReceived(message: RemoteMessage) {
        val signal = Signal.of(message.data) ?: return
        App.notify(this).fetcher.handle(signal)
    }

    // Firebase Messaging 26 marks the token API old, for its register() with an installation
    // id; the token is what the PC takes (docs/connection.md), and it is still the default.
    @Suppress("OVERRIDE_DEPRECATION")
    override fun onNewToken(token: String) = App.notify(this).registrar.newToken(token)
}
