package dev.shinochan.app

import android.app.Application
import android.content.Context
import com.facebook.drawee.backends.pipeline.Fresco
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.lynx.service.image.LynxImageService
import com.lynx.tasm.LynxEnv
import com.lynx.tasm.service.LynxServiceCenter

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        // <image> is drawn by Fresco.
        Fresco.initialize(this)
        LynxServiceCenter.inst().registerService(LynxImageService.getInstance())
        LynxServiceCenter.inst().registerService(HttpService)
        startFirebase()
        Dev.beforeEngine()
        LynxEnv.inst().init(this, null, null, null)
        Page.fontsAtOnce(this)
        Dev.afterEngine()
    }

    // Only with the Firebase project's settings (android/app/build.gradle.kts reads them from
    // google-services.json); without them there are no notifications. Nothing more starts
    // here: the token is asked for when notifications are turned on.
    private fun startFirebase() {
        if (BuildConfig.FCM_APP_ID.isEmpty() || BuildConfig.FCM_API_KEY.isEmpty()) return
        FirebaseApp.initializeApp(
            this,
            FirebaseOptions.Builder()
                .setApplicationId(BuildConfig.FCM_APP_ID)
                .setApiKey(BuildConfig.FCM_API_KEY)
                .setProjectId(BuildConfig.FCM_PROJECT_ID)
                .setGcmSenderId(BuildConfig.FCM_SENDER_ID)
                .build(),
        )
        Notices.channels(this)
    }

    companion object {
        @Volatile
        private var parts: NotifyParts? = null

        fun notify(context: Context): NotifyParts =
            parts ?: synchronized(this) { parts ?: NotifyParts(context.applicationContext).also { parts = it } }
    }
}
