package dev.shinochan.app

import android.annotation.SuppressLint
import android.content.Context
import android.os.Message
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream

// The closed WebView a mini-app runs in (docs/connection.md, 「道具」): no network (every
// request is refused here, and blocked besides), no files, no storage, no permissions, no
// windows, no dialogs, no way to another page, nothing of the app's own Java. It only ever
// loads the shell from the APK (assets/app-shell.html), which puts the app in a sandboxed
// frame.
object AppView {
    // Where the shell is, as far as the WebView knows: a name that resolves nowhere.
    const val ORIGIN = "https://shino-app.invalid"
    const val SHELL = "app-shell.html"

    // The oldest WebView (Chromium) the apps are tried on.
    const val FLOOR = 110

    interface Listener {
        // The shell is there (once).
        fun loaded()

        // Its renderer stopped (it crashed, or Android took it): the view is no use any more.
        fun gone()
    }

    fun ownBytes(scheme: String?) = scheme == "data" || scheme == "blob"

    fun frameMayLoad(mainFrame: Boolean, url: String?) =
        !mainFrame && (url == "about:srcdoc" || url == "about:blank")

    // The major version of a WebView package's versionName ("120.0.6099.230"), or null.
    fun majorOf(versionName: String?): Int? =
        versionName?.substringBefore('.')?.toIntOrNull()

    fun supported(context: Context): Boolean = try {
        val major = majorOf(WebView.getCurrentWebViewPackage()?.versionName)
        major != null && major >= FLOOR && context.packageManager.hasSystemFeature("android.software.webview")
    } catch (e: RuntimeException) {
        // No WebView installed (or it is being updated).
        false
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun make(context: Context, listener: Listener): WebView {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        val web = WebView(context)
        web.settings.run {
            javaScriptEnabled = true
            blockNetworkLoads = true
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            @Suppress("DEPRECATION")
            databaseEnabled = false
            setGeolocationEnabled(false)
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = true
            @Suppress("DEPRECATION")
            saveFormData = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            builtInZoomControls = false
            setSupportZoom(false)
        }
        CookieManager.getInstance().run {
            setAcceptCookie(false)
            setAcceptThirdPartyCookies(web, false)
        }
        web.webViewClient = Client(listener)
        web.webChromeClient = Chrome
        web.setDownloadListener(null)
        return web
    }

    private class Client(private val listener: Listener) : WebViewClient() {
        private var loaded = false

        // Nothing is fetched: the shell is given as data, and the app is inside it. data: and
        // blob: are the page's own bytes (the CSP lets images, fonts and media be them), so
        // the WebView makes those itself; everything else is refused.
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (ownBytes(request.url?.scheme)) null
            else WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

        // The app's own frame may be its srcdoc (or a blank one); nothing goes anywhere else.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
            !frameMayLoad(request.isForMainFrame, request.url?.toString())

        override fun onPageFinished(view: WebView, url: String?) {
            if (loaded) return
            loaded = true
            listener.loaded()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            listener.gone()
            return true
        }
    }

    private object Chrome : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) = request.deny()

        override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback) =
            callback.invoke(origin, false, false)

        override fun onShowFileChooser(
            view: WebView?,
            callback: ValueCallback<Array<android.net.Uri>>?,
            params: FileChooserParams?,
        ) = false

        override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
            result.cancel()
            return true
        }

        override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
            result.cancel()
            return true
        }

        override fun onJsPrompt(
            view: WebView?,
            url: String?,
            message: String?,
            defaultValue: String?,
            result: JsPromptResult,
        ): Boolean {
            result.cancel()
            return true
        }

        override fun onJsBeforeUnload(view: WebView?, url: String?, message: String?, result: JsResult): Boolean {
            result.cancel()
            return true
        }

        override fun onShowCustomView(view: android.view.View?, callback: CustomViewCallback?) {
            callback?.onCustomViewHidden()
        }

        override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?) = false
    }
}
