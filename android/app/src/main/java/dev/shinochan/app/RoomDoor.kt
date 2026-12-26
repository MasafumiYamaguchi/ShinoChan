package dev.shinochan.app

import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONException
import org.json.JSONObject

// Why the room's screen is not there (any more), in the words the screen shows.
enum class RoomFault(val words: String) {
    UNREACHABLE("部屋につながりません（room_unreachable）"),
    AUTH("部屋のパスワードが違います（room_auth）"),
    BUSY("ほかの画面で開いています（429）"),
    NO_ROUTE("この PC では部屋を見られません（404）"),
    STARTING("しのは起動中です（503）"),
    REMOVED("この端末の接続は解除されています（401）"),
    LOST("接続が切れました"),
    ;

    companion object {
        // A refusal of the PC. A tunnel's own 502 or 404 has no {error}: the network, not the room.
        fun of(code: Int, body: String): RoomFault {
            val error = try {
                JSONObject(body).optString("error")
            } catch (e: JSONException) {
                ""
            }
            return when {
                code == 401 -> REMOVED
                code == 404 && error == "no_route" -> NO_ROUTE
                code == 429 -> BUSY
                code == 502 && error == "room_unreachable" -> UNREACHABLE
                code == 502 && error == "room_auth" -> AUTH
                code == 503 -> STARTING
                else -> LOST
            }
        }

        // The reason of an end message ('lost', 'closing', 'removed').
        fun ended(reason: String): RoomFault = if (reason == "removed") REMOVED else LOST
    }
}

// The one request for the room's screen: GET /v1/room/screen, a stream of RoomFrames. The
// token stays here. No X-Shino-Can on it: the PC keeps a device's last word, so the page's
// (on /v1/state, with room=1) must stand.
class RoomDoor(client: OkHttpClient, private val link: () -> Link?) {
    private val client = client.newBuilder()
        // A ping comes every 10 s: 25 s of silence is a lost connection.
        .readTimeout(SILENCE_S, TimeUnit.SECONDS)
        // The stream has no end.
        .callTimeout(0, TimeUnit.SECONDS)
        .build()

    // How one connection ended. up: the PC had answered with the stream.
    data class Ended(val fault: RoomFault, val up: Boolean)

    inner class Watch {
        private var call: Call? = null

        @Volatile var cancelled = false
            private set

        // Any thread; ends run() soon.
        @Synchronized
        fun cancel() {
            cancelled = true
            call?.cancel()
        }

        @Synchronized
        private fun start(request: Request): Call? =
            if (cancelled) null else client.newCall(request).also { call = it }

        // Blocking: reads until the stream ends, each message to `each`.
        fun run(each: (RoomMsg) -> Unit): Ended {
            val at = link() ?: return Ended(RoomFault.REMOVED, false)
            var up = false
            return try {
                val request = Request.Builder()
                    .url("${at.base}$ROUTE")
                    .header("Authorization", "Bearer ${at.token}")
                    // Nothing between may gather the stream up to pack it.
                    .header("Accept-Encoding", "identity")
                    .build()
                val call = start(request) ?: return Ended(RoomFault.LOST, false)
                call.execute().use { res ->
                    val body = res.body ?: return Ended(RoomFault.LOST, false)
                    if (res.code != 200) return Ended(RoomFault.of(res.code, res.peekBody(1024).string()), false)
                    up = true
                    val frames = RoomFrames(body.byteStream().buffered())
                    var fault = RoomFault.LOST
                    while (!cancelled) {
                        val msg = frames.next() ?: break
                        if (msg is RoomMsg.End) {
                            fault = RoomFault.ended(msg.reason)
                            break
                        }
                        each(msg)
                    }
                    // Or close() would wait to drain a stream that has no end.
                    call.cancel()
                    Ended(fault, true)
                }
            } catch (e: IOException) {
                Ended(RoomFault.LOST, up)
            } catch (e: IllegalArgumentException) {
                Ended(RoomFault.LOST, up)
            }
        }
    }

    fun watch(): Watch = Watch()

    companion object {
        const val ROUTE = "/v1/room/screen"
        const val SILENCE_S = 25L
    }
}
