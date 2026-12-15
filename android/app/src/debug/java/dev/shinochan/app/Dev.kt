package dev.shinochan.app

import android.content.Context
import android.content.Intent
import android.util.Log
import com.lynx.service.devtool.LynxDevToolService
import com.lynx.service.log.LynxLogService
import com.lynx.tasm.LynxEnv
import com.lynx.tasm.LynxError
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder
import com.lynx.tasm.LynxViewClient
import com.lynx.tasm.provider.AbsTemplateProvider
import com.lynx.tasm.resourceprovider.LynxResourceCallback
import com.lynx.tasm.resourceprovider.LynxResourceRequest
import com.lynx.tasm.resourceprovider.LynxResourceResponse
import com.lynx.tasm.resourceprovider.generic.LynxGenericResourceFetcher
import com.lynx.tasm.service.LynxServiceCenter
import java.io.IOException
import okhttp3.Call
import okhttp3.Request
import okhttp3.Response

// Only in debug builds: the page from a dev server (`npm run dev`), Lynx's logs, and its
// DevTool, which hot reload goes through.
object Dev {
    fun beforeEngine() {
        LynxServiceCenter.inst().registerService(LynxLogService)
        LynxServiceCenter.inst().registerService(LynxDevToolService.INSTANCE)
        LynxEnv.inst().prepareDevToolForDevelopmentBeforeInit()
    }

    fun afterEngine() {
        LynxEnv.inst().enableLynxDebug(true)
        LynxEnv.inst().enableDevtool(true)
        LynxEnv.inst().enableLogBox(true)
    }

    // The bundle's address on the dev server: from the intent, else from the build. null is
    // the packed page.
    fun url(intent: Intent): String? =
        (intent.getStringExtra("devUrl") ?: BuildConfig.DEV_URL)
            .takeIf { it.startsWith("http://") || it.startsWith("https://") }

    fun load(builder: LynxViewBuilder) {
        builder.setTemplateProvider(Templates)
        builder.setGenericResourceFetcher(Files)
    }

    // A page of the debug APK's own as an app (assets/app-attacks, the device check in
    // docs/connection.md): `--es app net`, and where the check's receivers listen,
    // `--es receiver 192.168.1.20:8787` (a private address of the test machine). Without
    // one the pages aim at a name that resolves nowhere.
    fun app(context: Context, intent: Intent): Pair<String, String>? {
        val name = intent.getStringExtra("app")?.takeIf { PAGE.matches(it) } ?: return null
        val html = try {
            context.assets.open("app-attacks/$name.html").use { it.readBytes().toString(Charsets.UTF_8) }
        } catch (e: IOException) {
            return null
        }
        val receiver = intent.getStringExtra("receiver")?.takeIf { RECEIVER.matches(it) } ?: "receiver.invalid"
        // The DNS receiver answers for a zone of its own (a name under .test, never a real one).
        val page = html.replace("__RECEIVER_NAME__", "leak-check.test")
            .replace("__RECEIVER_HOST__", receiver.substringBefore(':'))
            .replace("__RECEIVER__", receiver)
        return "攻め: $name" to page
    }

    private val PAGE = Regex("^[a-z]{1,16}$")
    private val RECEIVER = Regex(
        "^(10\\.\\d{1,3}|192\\.168|172\\.(1[6-9]|2\\d|3[01]))(\\.\\d{1,3}){2}(:\\d{1,5})?$",
    )

    fun watch(view: LynxView) = view.addLynxViewClient(object : LynxViewClient() {
        override fun onReceivedError(error: LynxError) {
            Log.w("ShinoChan", "${error.errorCode} ${error.msg}")
        }
    })

    private fun get(url: String, done: (ByteArray?, String) -> Unit) =
        HttpService.client.newCall(Request.Builder().url(url).build()).enqueue(object : okhttp3.Callback {
            override fun onFailure(call: Call, e: IOException) = done(null, "$url: $e")
            override fun onResponse(call: Call, response: Response) {
                val bytes = try {
                    response.use { if (it.isSuccessful) it.body?.bytes() else null }
                } catch (e: IOException) {
                    null
                }
                done(bytes, "$url: HTTP ${response.code}")
            }
        })

    private object Templates : AbsTemplateProvider() {
        override fun loadTemplate(url: String, callback: AbsTemplateProvider.Callback) = get(url) { bytes, why ->
            if (bytes != null) callback.onSuccess(bytes) else callback.onFailed(why)
        }
    }

    // Fonts, and hot reload's patches.
    private object Files : LynxGenericResourceFetcher() {
        override fun fetchResource(request: LynxResourceRequest, callback: LynxResourceCallback<ByteArray>) =
            get(request.url) { bytes, why ->
                callback.onResponse(if (bytes != null) LynxResourceResponse.onSuccess(bytes) else failed(why))
            }

        override fun fetchResourcePath(request: LynxResourceRequest, callback: LynxResourceCallback<String>) =
            callback.onResponse(failed("nothing is stored"))

        @Suppress("UNCHECKED_CAST")
        private fun <T> failed(why: String) =
            LynxResourceResponse.onFailed(IOException(why)) as LynxResourceResponse<T>
    }
}
