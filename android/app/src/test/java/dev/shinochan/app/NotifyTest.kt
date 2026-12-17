package dev.shinochan.app

import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

// The shared samples: the same files the page's tests read.
private val REPO = generateSequence(File("").absoluteFile) { it.parentFile }
    .first { File(it, "src/__tests__/places.json").exists() }
private val FIXTURE = JSONObject(File(REPO, "src/__tests__/fixtures/door-v1.json").readText())

private fun JSONObject.toStrings(): Map<String, String> = keys().asSequence().associateWith { getString(it) }

class PlaceTest {
    @Test
    fun `a place is read as the page reads it`() {
        val cases = JSONObject(File(REPO, "src/__tests__/places.json").readText()).getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val case = cases.getJSONArray(i)
            val want = if (case.isNull(1)) null else case.getString(1)
            assertEquals(case.getString(0), want, Place.parse(case.getString(0)))
        }
    }

    @Test
    fun `the kept link is the page's`() {
        assertEquals(
            Link("https://my-pc.example.ts.net:8443", "t0k"),
            Link.read("""{"place":"my-pc.example.ts.net:8443","token":"t0k"}"""),
        )
        assertNull(Link.read(null))
        assertNull(Link.read("not json"))
        assertNull(Link.read("""{"place":"http://my-pc.example.ts.net","token":"t0k"}"""))
        assertNull(Link.read("""{"place":"my-pc.example.ts.net","token":""}"""))
    }
}

class SignalTest {
    @Test
    fun `what the PC sends is a signal`() {
        val data = FIXTURE.getJSONObject("push").getJSONArray("data")
        val kinds = (0 until data.length()).map { Signal.of(data.getJSONObject(it).toStrings())?.kind }
        assertEquals(listOf("reply", "reminder", "talk", "test"), kinds)
        // A mini-app's notice (src/__tests__/fixtures/apps-v1.json, appNotice).
        assertEquals(
            Signal("app", "0b0c0d0e-0000-4000-8000-0000000000a5"),
            Signal.of(mapOf("v" to "1", "k" to "app", "id" to "0b0c0d0e-0000-4000-8000-0000000000a5")),
        )
    }

    @Test
    fun `anything else is dropped`() {
        val bad = FIXTURE.getJSONObject("push").getJSONArray("dataRejected")
        for (i in 0 until bad.length()) assertNull(Signal.of(bad.getJSONObject(i).toStrings()))
        assertNull(Signal.of(mapOf("v" to "1", "k" to "reply")))
        assertNull(Signal.of(mapOf("v" to "1", "k" to "reply", "id" to "0B0C0D0E-0000-4000-8000-000000000020")))
    }
}

class LookTest {
    private val list = FIXTURE.getJSONObject("notices").getJSONObject("list").getJSONObject("response")
        .getJSONArray("notices")
    private fun sample(i: Int) = Notice.read(list.getJSONObject(i).toString())!!

    @Test
    fun `each kind has its channel and title, and a test goes with the replies`() {
        assertEquals(listOf("reply", "reminder", "talk", "app", "send"), Looks.CHANNELS.map { it.id })
        assertEquals(Look("reminder", "リマインド", "15時から歯医者です。"), Looks.of(sample(0)))
        assertEquals("talk", Looks.of(sample(3)).channel)
        assertEquals("しのから", Looks.of(sample(3)).title)
        val test = Notice.read(FIXTURE.getJSONObject("push").getJSONObject("test").getJSONObject("notice").toString())!!
        assertEquals(Look("reply", "通知のテスト", "通知のテストです"), Looks.of(test))
    }

    @Test
    fun `a reply as she said it, a failed one, and one whose words did not come`() {
        assertEquals(Looks.FAILED, Looks.of(sample(2)).text)
        // 'stop' is the usual end: her words as they are.
        assertEquals(
            Look("reply", "しのの返事", "考えてみたんですけど、まずは週末に一度試してみるのがいいと思います。"),
            Looks.of(sample(1)),
        )
        val look = Looks.contentless(Signal("reminder", "0b0c0d0e-0000-4000-8000-000000000021"))
        assertEquals(Look("reminder", "リマインド", "しのからお知らせがあります（開くと読めます）"), look)
    }
}

class NoticeFetcherTest {
    private val server = MockWebServer()
    private val take = FIXTURE.getJSONObject("notices").getJSONObject("take")
    private val signal = Signal("reminder", "0b0c0d0e-0000-4000-8000-000000000021")

    private class Seen : NoticeOutput {
        var front = false
        var allowed = true
        val log = mutableListOf<String>()
        override fun inFront() = front
        override fun canShow() = allowed
        override fun passToApp(id: String) { log += "app $id" }
        override fun show(notice: Notice) { log += "show ${notice.id} ${notice.text}" }
        override fun showContentless(signal: Signal) { log += "contentless ${signal.id}" }
    }

    private val out = Seen()
    private lateinit var fetcher: NoticeFetcher

    @Before
    fun start() {
        server.start()
        val base = server.url("/").toString().trimEnd('/')
        fetcher = NoticeFetcher(OkHttpClient(), { Link(base, "t0k") }, out)
    }

    @After
    fun stop() = server.shutdown()

    private fun answer(status: Int, body: Any) =
        server.enqueue(MockResponse().setResponseCode(status).setBody(body.toString()))

    @Test
    fun `a notice is taken and shown`() {
        answer(200, take.getJSONObject("response"))
        assertTrue(fetcher.handle(signal) is Taken.Got)
        val asked = server.takeRequest()
        assertEquals("POST", asked.method)
        assertEquals("/v1/notices/${signal.id}/take", asked.path)
        assertEquals("Bearer t0k", asked.getHeader("Authorization"))
        assertEquals(listOf("show ${signal.id} 15時から歯医者です。"), out.log)
    }

    @Test
    fun `in front the app shows it, and a seen one nobody does`() {
        out.front = true
        answer(200, take.getJSONObject("response"))
        fetcher.handle(signal)
        out.front = false
        answer(200, JSONObject(take.getJSONObject("response").toString()).put("seen", true))
        fetcher.handle(signal)
        assertEquals(listOf("app ${signal.id}"), out.log)
    }

    @Test
    fun `withdrawn or unknown, nothing is shown`() {
        for (refused in listOf("withdrawn", "unknown")) {
            val r = take.getJSONObject(refused)
            answer(r.getInt("status"), r.getJSONObject("body"))
            assertEquals(Taken.Gone, fetcher.handle(signal))
        }
        assertEquals(emptyList<String>(), out.log)
    }

    @Test
    fun `with no answer, that there is something`() {
        // A tunnel's own 404 is not the PC's word.
        answer(404, "not found")
        assertEquals(Taken.Failed, fetcher.handle(signal))
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START))
        assertEquals(Taken.Failed, fetcher.handle(signal))
        assertEquals(listOf("contentless ${signal.id}", "contentless ${signal.id}"), out.log)
    }

    @Test
    fun `a PC that holds the request is given up on after 8 s`() {
        // Takes the request and never answers.
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { silent ->
            val held = thread { runCatching { silent.accept().use { Thread.sleep(30_000) } } }
            val slow = NoticeFetcher(OkHttpClient(), { Link("http://127.0.0.1:${silent.localPort}", "t0k") }, out)
            val started = System.nanoTime()
            assertEquals(Taken.Failed, slow.handle(signal))
            val seconds = (System.nanoTime() - started) / 1e9
            assertTrue("$seconds s", seconds in 7.5..12.0)
            held.interrupt()
        }
        assertEquals(listOf("contentless ${signal.id}"), out.log)
    }

    @Test
    fun `not asked for when the phone would not show it`() {
        out.allowed = false
        assertEquals(Taken.Left, fetcher.handle(signal))
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `unpaired, nothing is asked`() {
        val alone = NoticeFetcher(OkHttpClient(), { null }, out)
        assertEquals(Taken.Gone, alone.handle(signal))
        assertEquals(0, server.requestCount)
    }
}

class PushDoorTest {
    private val server = MockWebServer()
    private val push = FIXTURE.getJSONObject("push")
    private lateinit var link: Link

    @Before
    fun start() {
        server.start()
        link = Link(server.url("/").toString().trimEnd('/'), "t0k")
    }

    @After
    fun stop() = server.shutdown()

    private fun answer(status: Int, body: Any) =
        server.enqueue(MockResponse().setResponseCode(status).setBody(body.toString()))

    @Test
    fun `the token is put, and what the PC says comes back`() {
        val register = push.getJSONObject("register")
        val token = register.getJSONObject("request").getString("token")
        answer(200, register.getJSONObject("response"))
        assertEquals("on", PushDoor(OkHttpClient()).put(link, token))
        val asked = server.takeRequest()
        assertEquals("PUT", asked.method)
        assertEquals("/v1/push", asked.path)
        assertEquals(register.getJSONObject("request").toString(), JSONObject(asked.body.readUtf8()).toString())
        val off = register.getJSONArray("off")
        answer(200, off.getJSONObject(0))
        assertEquals("no_key", PushDoor(OkHttpClient()).put(link, token))
        answer(200, off.getJSONObject(1))
        assertEquals("unhealthy", PushDoor(OkHttpClient()).put(link, token))
        val none = register.getJSONObject("notOffered")
        answer(none.getInt("status"), none.getJSONObject("body"))
        assertEquals("none", PushDoor(OkHttpClient()).put(link, token))
        answer(401, JSONObject().put("error", "unauthorized"))
        assertEquals("removed", PushDoor(OkHttpClient()).put(link, token))
        answer(502, "<html>")
        assertEquals("lost", PushDoor(OkHttpClient()).put(link, token))
    }

    @Test
    fun `turning off is done when the PC has nothing to stop`() {
        answer(200, push.getJSONObject("unregister").getJSONObject("response"))
        assertTrue(PushDoor(OkHttpClient()).delete(link))
        assertEquals("DELETE", server.takeRequest().method)
        val none = push.getJSONObject("unregister").getJSONObject("notOffered")
        answer(none.getInt("status"), none.getJSONObject("body"))
        assertTrue(PushDoor(OkHttpClient()).delete(link))
        answer(502, "")
        assertEquals(false, PushDoor(OkHttpClient()).delete(link))
    }
}
