package dev.shinochan.app

import java.io.File
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

// The confirm screen's rules (Sends.kt), against the samples the page's tests read
// (src/__tests__/fixtures/sends-v1.json): the hash over the bytes as they came, what is shown,
// the answers, the 700 ms, and that only the confirm screen reaches /v1/sends.

private val REPO = generateSequence(File("").absoluteFile) { it.parentFile }
    .first { File(it, "src/__tests__/places.json").exists() }
private val SENDS = JSONObject(File(REPO, "src/__tests__/fixtures/sends-v1.json").readText())
private fun one(name: String) = SENDS.getJSONObject("one").getJSONObject(name).getJSONObject("response")
private fun JSONArray.strings() = (0 until length()).map { getString(it) }

class SendHashTest {
    @Test
    fun `the hash is sha256 over the UTF-8 bytes of canonical as it came`() {
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", SendRules.sha256(""))
        for (name in listOf("plain", "reply")) {
            val o = one(name)
            assertTrue(name, SendRules.matches(o.getString("canonical"), o.getString("hash")))
        }
    }

    @Test
    fun `a canonical that is not the one hashed is not shown`() {
        val tampered = one("tampered")
        assertFalse(SendRules.matches(tampered.getString("canonical"), tampered.getString("hash")))
        // Lower-case hex only, as the PC writes it.
        val upper = one("upperHash")
        assertFalse(SendRules.matches(upper.getString("canonical"), upper.getString("hash")))
        val plain = one("plain")
        assertFalse(SendRules.matches(plain.getString("canonical"), ""))
        // Read and written again is another string: not what the hash is of.
        val again = JSONObject(plain.getString("canonical")).toString()
        assertFalse(SendRules.matches(again, plain.getString("hash")))
        assertFalse(SendRules.matches(plain.getString("canonical") + " ", plain.getString("hash")))
    }
}

class SendViewTest {
    private fun shown(name: String): JSONObject = SENDS.getJSONObject("one").getJSONObject(name).getJSONObject("show")

    @Test
    fun `every address in full, the subject, the whole body, and what kind of mail it is`() {
        for (name in listOf("plain", "reply")) {
            val want = shown(name)
            val view = SendRules.read(one(name).getString("canonical"))!!
            assertEquals(want.getJSONArray("to").strings(), view.to.map { it.shown() })
            assertEquals(want.getJSONArray("cc").strings(), view.cc.map { it.shown() })
            assertEquals(want.getJSONArray("bcc").strings(), view.bcc.map { it.shown() })
            assertEquals(want.getString("subject"), view.subject)
            assertEquals(want.getString("body"), view.body)
            assertEquals(want.getBoolean("reply"), view.reply)
            assertEquals(want.getBoolean("htmlDropped"), view.htmlDropped)
        }
        // The emoji joiner in a subject is a subject's.
        assertTrue(SendRules.read(one("reply").getString("canonical"))!!.subject.contains('‍'))
    }

    @Test
    fun `a mail with hidden characters or not of the shape is not shown`() {
        assertNull(SendRules.read(one("hidden").getString("canonical")))
        val plain = JSONObject(one("plain").getString("canonical"))
        fun with(change: JSONObject.() -> Unit) = JSONObject(plain.toString()).apply(change).toString()
        for (bad in listOf(
            "not json",
            "[]",
            with { put("subject", "a\r\nBcc: x@example.com") },
            with { put("subject", "a​b") },
            with { put("to", JSONArray()) },
            with { put("to", JSONArray().put(JSONObject().put("name", "").put("address", "no-at-sign"))) },
            with { put("to", JSONArray().put(JSONObject().put("name", "").put("address", "a b@example.com"))) },
            with { put("cc", JSONArray().put(JSONObject().put("name", "x⁦y").put("address", "a@example.com"))) },
            with { put("bcc", JSONArray().put(JSONObject().put("name", "x").put("address", "a@exa­mple.com"))) },
            with { remove("htmlDropped") },
            with { remove("body") },
        )) assertNull(bad, SendRules.read(bad))
        // A body is the PC's to send as it is: its line ends and tabs too.
        assertNotNull(SendRules.read(with { put("body", "a\tb\r\n‏c") }))
        // A reply is known by either.
        assertTrue(SendRules.read(with { put("threadId", "18c0") })!!.reply)
        assertTrue(SendRules.read(with { put("inReplyTo", "<a@b>") })!!.reply)
        assertFalse(SendRules.read(with { put("references", "<a@b>") })!!.reply)
    }

    @Test
    fun `a name is shown with the address, never instead of it`() {
        assertEquals("a@example.com", Address("", "a@example.com").shown())
        assertEquals("a@example.com", Address("  ", "a@example.com").shown())
        assertEquals("経理 <keiri@example.com>", Address("経理", "keiri@example.com").shown())
    }
}

class SendAnswerTest {
    @Test
    fun `what POST and DELETE answered, as the screen reads it`() {
        for (key in listOf("post", "delete")) {
            val answers = SENDS.getJSONObject(key).getJSONArray("answers")
            for (i in 0 until answers.length()) {
                val a = answers.getJSONObject(i)
                val got = if (key == "post") SendDoor.readSent(a.getInt("status"), a.getJSONObject("body").toString())
                else SendDoor.readCancelled(a.getInt("status"), a.getJSONObject("body").toString())
                assertEquals("$key $a", a.getString("outcome"), got)
            }
        }
        assertEquals("lost", SendDoor.readSent(200, "not json"))
    }

    @Test
    fun `what GET answered`() {
        val ok = SendDoor.readFetched(200, one("plain").toString()) as SendDoor.Fetched.Ok
        assertEquals(one("plain").getString("canonical"), ok.canonical)
        assertEquals("waiting", ok.state)
        val unknown = SENDS.getJSONObject("one").getJSONObject("unknown")
        assertEquals(SendDoor.Fetched.No("no_send"), SendDoor.readFetched(404, unknown.getJSONObject("body").toString()))
        assertEquals(SendDoor.Fetched.No("none"), SendDoor.readFetched(404, """{"error":"no_route"}"""))
        assertEquals(SendDoor.Fetched.No("removed"), SendDoor.readFetched(401, """{"error":"unauthorized"}"""))
        assertEquals(SendDoor.Fetched.No("lost"), SendDoor.readFetched(404, "<html>"))
        assertEquals(SendDoor.Fetched.No("lost"), SendDoor.readFetched(200, """{"canonical":{},"hash":"x"}"""))
        assertEquals(SendDoor.Fetched.No("lost"), SendDoor.readFetched(502, ""))
    }

    @Test
    fun `each answer has its words, and unknown says to look in Gmail`() {
        assertEquals("送れたか分かりません。Gmail の送信済みを見てください", SendWords.outcome("unknown"))
        assertEquals(SendWords.UNKNOWN, SendWords.outcome("was_unknown"))
        assertEquals(SendWords.UNKNOWN, SendWords.stateOf("unknown"))
        assertNull(SendWords.stateOf("waiting"))
        val outcomes = (0 until SENDS.getJSONObject("post").getJSONArray("answers").length())
            .map { SENDS.getJSONObject("post").getJSONArray("answers").getJSONObject(it).getString("outcome") }
        val said = outcomes.map { SendWords.outcome(it) }
        assertTrue(said.all { it.isNotBlank() })
        // Only no answer at all is tried again (with the same requestId).
        assertEquals(listOf("lost"), outcomes.filterNot(SendWords::final).distinct())
        assertEquals("HTML の飾りは落として送ります", SendWords.HTML_DROPPED)
    }
}

class ConfirmGateTest {
    @Test
    fun `送る opens 700 ms after the mail is shown, and never before it is`() {
        assertEquals(700L, SendRules.WAIT_MS)
        val gate = ConfirmGate()
        assertFalse(gate.open(0))
        assertFalse(gate.open(10_000))
        gate.shown(1_000)
        assertFalse(gate.open(1_000))
        assertFalse(gate.open(1_699))
        assertTrue(gate.open(1_700))
        assertTrue(gate.open(5_000))
    }
}

class SendDoorTest {
    private lateinit var server: MockWebServer
    private lateinit var door: SendDoor
    private val id = one("plain").getString("id")

    @Before
    fun start() {
        server = MockWebServer().apply { start() }
        val base = server.url("/").toString().trimEnd('/')
        door = SendDoor(OkHttpClient()) { Link(base, "t0k") }
    }

    @After
    fun stop() = server.shutdown()

    @Test
    fun `reads, sends with the confirm mark and one requestId, cancels`() {
        server.enqueue(MockResponse().setBody(one("plain").toString()))
        assertTrue(door.get(id) is SendDoor.Fetched.Ok)
        val got = server.takeRequest()
        assertEquals("GET", got.method)
        assertEquals("/v1/sends/$id", got.path)
        assertEquals("Bearer t0k", got.getHeader("Authorization"))
        assertNull(got.getHeader("X-Shino-Surface"))

        val hash = one("plain").getString("hash")
        server.enqueue(MockResponse().setResponseCode(502))
        server.enqueue(MockResponse().setBody("""{"state":"sent"}"""))
        assertEquals("lost", door.send(id, hash, "1b2c3d4e-0000-4000-8000-000000000001"))
        assertEquals("sent", door.send(id, hash, "1b2c3d4e-0000-4000-8000-000000000001"))
        val bodies = (1..2).map {
            val sent = server.takeRequest()
            assertEquals("POST", sent.method)
            assertEquals("/v1/sends/$id", sent.path)
            assertEquals("confirm", sent.getHeader("X-Shino-Surface"))
            JSONObject(sent.body.readUtf8())
        }
        for (b in bodies) {
            assertEquals(setOf("hash", "requestId"), b.keys().asSequence().toSet())
            assertEquals(hash, b.getString("hash"))
        }
        assertEquals(bodies[0].getString("requestId"), bodies[1].getString("requestId"))

        server.enqueue(MockResponse().setBody("""{"state":"cancelled"}"""))
        assertEquals("cancelled", door.cancel(id))
        val cancelled = server.takeRequest()
        assertEquals("DELETE", cancelled.method)
        assertEquals("/v1/sends/$id", cancelled.path)
        assertNull(cancelled.getHeader("X-Shino-Surface"))
    }

    @Test
    fun `an id that is not one, or no link, asks nothing`() {
        assertEquals(SendDoor.Fetched.No("no_send"), door.get("../apps/a_k3f9x2m1"))
        assertEquals("no_send", door.send("a/b", "x", "y"))
        assertEquals("no_send", door.cancel(""))
        val unlinked = SendDoor(OkHttpClient()) { null }
        assertEquals(SendDoor.Fetched.No("unlinked"), unlinked.get(id))
        assertEquals("unlinked", unlinked.send(id, "x", "y"))
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `no answer is lost`() {
        server.shutdown()
        assertEquals(SendDoor.Fetched.No("lost"), door.get(id))
        assertEquals("lost", door.send(id, "x", "y"))
    }
}

class SendNoticeTest {
    @Test
    fun `a send's signal and notice, and where a tap goes`() {
        val data = SENDS.getJSONObject("push").getJSONObject("data")
        val signal = Signal.of(data.keys().asSequence().associateWith { data.getString(it) })!!
        assertEquals("send", signal.kind)
        assertEquals(signal.id, Looks.sendOf(signal))
        val notice = Notice.read(SENDS.getJSONObject("notice").toString())!!
        assertEquals("send", notice.kind)
        assertEquals(Look("send", "送る前の確認", "送る前の確認: 明日の打ち合わせ"), Looks.of(notice))
        assertEquals(SENDS.getJSONObject("notice").getString("sendId"), Looks.sendOf(notice))
        assertTrue(Looks.CHANNELS.any { it.id == "send" })
        // Without its own sendId, the notice's id is the send's.
        fun copy() = JSONObject(SENDS.getJSONObject("notice").toString())
        val bare = Notice.read(copy().apply { remove("sendId") }.toString())!!
        assertEquals(bare.id, Looks.sendOf(bare))
        // A sendId that is not an id is not one.
        val odd = Notice.read(copy().put("sendId", "../x").toString())!!
        assertNull(odd.sendId)
        // Other kinds open the conversation.
        assertNull(Looks.sendOf(Signal("reply", signal.id)))
    }
}

// The mini-apps and the page's surfaces have no way to /v1/sends: the bridge's door asks for
// an app and its saved values only, and only the confirm screen's door names the route or
// sets the confirm mark.
class SendIsolationTest {
    @Test
    fun `the mini-apps' door has no route to the sends`() {
        assertEquals(setOf("", "/kv"), AppDoor.ROUTES)
        val ids = listOf("a_k3f9x2m1", "../sends/x", "a_k3f9x2m1/../../sends", "sends", "a_k3f9x2m1%2F..")
        val paths = listOf("", "/kv", "/../../sends", "/../sends/x", "/previous")
        val routes = ids.flatMap { id -> paths.mapNotNull { AppDoor.routeOf(id, it) } }
        assertEquals(listOf("/v1/apps/a_k3f9x2m1", "/v1/apps/a_k3f9x2m1/kv"), routes)
    }

    @Test
    fun `the mini-apps' door asks the PC for nothing else`() {
        val server = MockWebServer().apply { start() }
        try {
            repeat(6) { server.enqueue(MockResponse().setResponseCode(404).setBody("""{"error":"unknown"}""")) }
            val base = server.url("/").toString().trimEnd('/')
            val door = AppDoor(OkHttpClient()) { Link(base, "t0k") }
            for (id in listOf("a_k3f9x2m1", "../sends/x", "a_k3f9x2m1/../../sends")) {
                door.doc(id)
                door.kv(id)
                door.put(id, """{"set":{}}""")
            }
            assertEquals(3, server.requestCount)
            repeat(3) {
                val asked = server.takeRequest()
                assertTrue(asked.path!!, asked.path!!.startsWith("/v1/apps/a_k3f9x2m1"))
                assertNull(asked.getHeader("X-Shino-Surface"))
            }
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `only the confirm screen's door names the sends or sets the confirm mark`() {
        val main = File(REPO, "android/app/src/main")
        val files = main.walkTopDown().filter { it.isFile && it.extension in setOf("kt", "java", "html", "js", "xml") }.toList()
        assertTrue(files.any { it.name == "app-shell.html" })
        val naming = files.filter {
            val text = it.readText()
            text.contains("/v1/sends") || text.contains("X-Shino-Surface", ignoreCase = true)
        }.map { it.name }
        assertEquals(listOf("Sends.kt"), naming)
        // And in it, the mark only goes on the POST.
        val door = File(main, "java/dev/shinochan/app/Sends.kt").readText()
        assertEquals(1, Regex("header\\(SURFACE").findAll(door).count())
        assertTrue(door.contains("if (method == \"POST\") header(SURFACE, CONFIRM)"))
    }
}
