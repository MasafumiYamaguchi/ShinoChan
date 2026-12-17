package dev.shinochan.app

import com.lynx.jsbridge.network.HttpRequest
import com.lynx.jsbridge.network.HttpResponse
import com.lynx.jsbridge.network.HttpStreamingDelegate
import com.lynx.react.bridge.JavaOnlyMap
import com.lynx.tasm.service.ILynxHttpService
import com.lynx.tasm.service.LynxHttpRequestCallback
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

// A network error as its cause, with the exception's class (the page says the same from the
// class name it is given: src/state/words.ts, failureWords).
object NetWords {
    fun of(e: IOException): String {
        val name = e.javaClass.simpleName
        val kind = when {
            e is java.net.SocketTimeoutException || (e is java.io.InterruptedIOException && e.message == "timeout") -> "接続タイムアウト"
            e is javax.net.ssl.SSLException -> "TLS エラー"
            e is java.net.UnknownHostException -> "名前解決エラー（DNS）"
            e is java.net.NoRouteToHostException -> "ホストへの経路がありません"
            e is java.net.ConnectException -> "接続を拒否されました"
            else -> "ネットワークエラー"
        }
        return "$kind（$name）"
    }
}

// lynx.fetch. Lynx's own service drops a request that is silent for 10 s, and the PC holds
// one for 8 (docs/connection.md): too close. Otherwise it does what Lynx's does.
object HttpService : ILynxHttpService {
    // What Lynx's service says when there was no answer: the app knows it.
    private const val NO_ANSWER = 499

    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    override fun request(request: HttpRequest, callback: LynxHttpRequestCallback) =
        send(request, callback, null)

    override fun requestStreaming(
        request: HttpRequest,
        callback: LynxHttpRequestCallback,
        delegate: HttpStreamingDelegate,
    ) = send(request, callback, delegate)

    private fun send(
        request: HttpRequest,
        callback: LynxHttpRequestCallback,
        delegate: HttpStreamingDelegate?,
    ) {
        val answer = HttpResponse().apply {
            url = request.url
            statusCode = NO_ANSWER
        }
        // A URL or a header that OkHttp does not take throws here, on Lynx's thread.
        val asked = try {
            read(request)
        } catch (e: IllegalArgumentException) {
            return callback.invoke(answer.apply { statusText = e.toString() })
        }
        client.newCall(asked).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) =
                callback.invoke(answer.apply { statusText = e.toString() })

            override fun onResponse(call: Call, response: Response) = response.use {
                val body = try {
                    if (delegate == null) it.body?.bytes() else null
                } catch (e: IOException) {
                    return callback.invoke(answer.apply { statusText = e.toString() })
                }
                callback.invoke(
                    answer.apply {
                        statusCode = it.code
                        statusText = it.message
                        httpHeaders = headers(it)
                        if (body != null) httpBody = body
                    },
                )
                if (delegate != null) {
                    it.body?.byteStream()?.use(delegate::streamingBody)
                    delegate.onEnd()
                }
            }
        })
    }

    private fun read(request: HttpRequest): Request {
        val method = request.httpMethod.uppercase()
        val body = (request.httpBody ?: ByteArray(0)).takeUnless { method == "GET" || method == "HEAD" }
        return Request.Builder()
            .url(request.url)
            .method(method, body?.toRequestBody())
            .apply { for ((name, value) in request.httpHeaders) header(name, value.toString()) }
            .build()
    }

    private fun headers(response: Response) = JavaOnlyMap().apply {
        for ((name, values) in response.headers.toMultimap()) put(name, values.joinToString(", "))
    }
}
