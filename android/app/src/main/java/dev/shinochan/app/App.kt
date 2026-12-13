package dev.shinochan.app

import android.app.Application
import com.facebook.drawee.backends.pipeline.Fresco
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
        Dev.beforeEngine()
        LynxEnv.inst().init(this, null, null, null)
        Page.fontsAtOnce(this)
        Dev.afterEngine()
    }
}
