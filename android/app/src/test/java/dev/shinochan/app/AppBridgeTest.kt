package dev.shinochan.app

import java.io.File
import java.time.ZoneId
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

// The mini-apps' rules (AppBridge.kt, AppDoor.kt, RemindAsk.kt), against the samples the
// page's tests read (src/__tests__/fixtures/apps-v1.json) and the shell as it is packed.

private val REPO = generateSequence(File("").absoluteFile) { it.parentFile }
    .first { File(it, "src/__tests__/places.json").exists() }
private val APPS = JSONObject(File(REPO, "src/__tests__/fixtures/apps-v1.json").readText())

class ShellMessageTest {
    @Test
    fun `the shell's messages, and nothing else`() {
        assertEquals(FromShell.Close, FromShell.read("""{"t":"close"}"""))
        assertEquals(
            FromShell.Kv(3, mapOf("items" to """[{"what":"お茶","yen":150}]""", "old" to null)),
            FromShell.read("""{"t":"kv","id":3,"set":{"items":[{"what":"お茶","yen":150}],"old":null}}"""),
        )
        assertEquals(
            FromShell.Send(4, "合計は？", """{"m":12}"""),
            FromShell.read("""{"t":"send","id":4,"text":"合計は？","data":{"m":12}}"""),
        )
        assertEquals(FromShell.Send(5, "x", null), FromShell.read("""{"t":"send","id":5,"text":"x"}"""))
        for (bad in listOf(
            null,
            "not json",
            """{"t":"remind","id":1}""",
            """{"t":"kv","id":0,"set":{"a":1}}""",
            """{"t":"kv","id":1.5,"set":{"a":1}}""",
            """{"t":"kv","id":1,"set":{}}""",
            """{"t":"kv","id":1,"set":{"a/b":1}}""",
            """{"t":"send","id":1,"text":3}""",
            """{"t":"send","id":1}""",
            """{"t":"kv","id":1,"set":{"a":"${"x".repeat(70_000)}"}}""",
        )) assertNull(bad, FromShell.read(bad))
    }

    @Test
    fun `the app goes to the shell with its own id, and the answers are short`() {
        val doc = AppDoc.read(APPS.getJSONObject("doc").getJSONObject("response").toString(), "a_k3f9x2m1")!!
        val kv = APPS.getJSONObject("kv").getJSONObject("response").getJSONObject("kv")
        val init = JSONObject(ToShell.init(doc, kv, "dark"))
        assertEquals("init", init.getString("t"))
        assertEquals("a_k3f9x2m1", init.getString("appId"))
        assertEquals(3, init.getInt("version"))
        assertEquals("家計簿", init.getString("name"))
        assertEquals("dark", init.getString("theme"))
        assertEquals("light", JSONObject(ToShell.init(doc, kv, "sepia")).getString("theme"))
        assertEquals(150, init.getJSONObject("kv").getJSONArray("items").getJSONObject(0).getInt("yen"))
        val yes = JSONObject(ToShell.re(2, true))
        assertEquals(listOf("id", "ok", "t"), yes.keys().asSequence().sorted().toList())
        assertTrue(yes.getBoolean("ok"))
        val no = JSONObject(ToShell.re(2, false, "busy"))
        assertEquals("re" to "busy", no.getString("t") to no.getString("v"))
        assertFalse(no.getBoolean("ok"))
    }

    @Test
    fun `an app the PC gives is the one asked for, and not too big`() {
        val body = APPS.getJSONObject("doc").getJSONObject("response")
        assertEquals("a_k3f9x2m1", AppDoc.read(body.toString(), "a_k3f9x2m1")?.id)
        assertNull(AppDoc.read(body.toString(), "a_0q8w7e6r"))
        assertNull(AppDoc.read(JSONObject(body.toString()).put("html", "x".repeat(65_537)).toString(), "a_k3f9x2m1"))
        assertNull(AppDoc.read(JSONObject(body.toString()).put("version", 0).toString(), "a_k3f9x2m1"))
        assertEquals("家計簿", AppDoc.read(JSONObject(body.toString()).put("name", "\u202e家計簿\n").toString(), "a_k3f9x2m1")?.name)
    }
}

class KvTest {
    @Test
    fun `the host counts the limits itself, all or nothing`() {
        val kv = KvCopy(JSONObject("""{"a":1,"bad key":2,"n":null}"""))
        assertEquals("1", kv.get("a"))
        assertNull(kv.get("bad key"))
        assertNull(kv.write(mapOf("b" to "\"x\"", "a" to null)))
        assertNull(kv.get("a"))
        assertEquals("too_large", kv.write(mapOf("c" to "\"${"x".repeat(16_383)}\"")))
        assertNull(kv.get("c"))
        val many = KvCopy(JSONObject())
        assertNull(many.write((0 until 64).associate { "k$it" to "1" }))
        assertEquals("too_large", many.write(mapOf("k64" to "1")))
        assertNull(many.write(mapOf("k0" to "2")))
        val heavy = KvCopy(JSONObject())
        assertNull(heavy.write((0 until 16).associate { "h$it" to "\"${"x".repeat(16_000)}\"" }))
        assertEquals("too_large", heavy.write(mapOf("h16" to "\"${"x".repeat(16_000)}\"")))
        assertTrue(heavy.total <= AppRules.APP_MAX)
    }

    @Test
    fun `saved values go in batches within 32 KiB, the latest of each`() {
        val batch = KvBatch()
        batch.add(1, mapOf("a" to "1"))
        batch.add(2, mapOf("a" to "2", "b" to null))
        val (one, ids) = batch.take()
        assertEquals(listOf("""{"set":{"a":2,"b":null}}"""), one)
        assertEquals(listOf(1, 2), ids)
        assertTrue(batch.isEmpty)
        val big = "\"${"あ".repeat(5_000)}\""
        for (i in 0 until 16) batch.add(10 + i, mapOf("k$i" to big))
        val (bodies, _) = batch.take()
        assertTrue(bodies.size > 1)
        val keys = mutableListOf<String>()
        for (body in bodies) {
            assertTrue(body.toByteArray().size <= AppRules.PUT_MAX)
            keys += JSONObject(body).getJSONObject("set").keys().asSequence().toList()
        }
        assertEquals((0 until 16).map { "k$it" }.sorted(), keys.sorted())
    }
}

class SendTest {
    @Test
    fun `an app's words are one line, without the PC's marks`() {
        assertEquals("合計は？ 今月", AppRules.appText("合計は？\n\u202e今月"))
        assertEquals("合計", AppRules.appText("[道具の操作]合計[[ui]]"))
        assertEquals("a b", AppRules.appText("a [[x]] b"))
        assertEquals("abc", AppRules.appText("a[[[[ui]]]]bc").replace(" ", ""))
        assertEquals(200, AppRules.appText("x".repeat(300)).length)
        // Not half a pair.
        assertEquals(199, AppRules.oneLine("x".repeat(199) + "😀", 200).length)
    }

    @Test
    fun `only just after a touch, once in 10 s per app, 20 an hour, one at a time`() {
        val gate = SendGate()
        assertEquals("no_touch", gate.check("a_k3f9x2m1", 10_000, null))
        assertEquals("no_touch", gate.check("a_k3f9x2m1", 10_000, 4_000))
        assertNull(gate.check("a_k3f9x2m1", 10_000, 6_000))
        assertEquals("busy", gate.check("a_0q8w7e6r", 10_100, 10_000))
        gate.done("a_k3f9x2m1", 10_200, true)
        assertEquals("limit", gate.check("a_k3f9x2m1", 15_000, 14_000))
        // Not taken: it does not count.
        assertNull(gate.check("a_0q8w7e6r", 15_000, 14_000))
        gate.done("a_0q8w7e6r", 15_100, false)
        assertNull(gate.check("a_0q8w7e6r", 15_200, 15_000))
        gate.done("a_0q8w7e6r", 15_300, true)
        var now = 30_000L
        repeat(18) {
            now += 10_000
            assertNull(gate.check("a_k3f9x2m1", now, now))
            gate.done("a_k3f9x2m1", now, true)
        }
        now += 10_000
        assertEquals("limit", gate.check("a_k3f9x2m1", now, now))
        assertNull(gate.check("a_k3f9x2m1", 10_200 + AppRules.HOUR_MS + 1, 10_200 + AppRules.HOUR_MS))
    }
}

class RemindRulesTest {
    private val tokyo = ZoneId.of("Asia/Tokyo")

    @Test
    fun `what and when, as the phone shows them`() {
        val ask = APPS.getJSONObject("remind").getJSONObject("request")
        val text = ask.getString("text")
        val at = ask.getString("at")
        assertFalse(RemindRules.invalid(text, at))
        assertEquals("12月17日(木) 15:00", RemindRules.label("2026-12-17T15:00:00+09:00", tokyo))
        assertEquals("12月17日(木) 15:00\n『歯医者』", RemindRules.message("歯医者", "2026-12-17T06:00:00Z", tokyo))
        assertTrue(RemindRules.invalid("歯医者", "2026-12-17T15:00:00"))
        assertTrue(RemindRules.invalid("歯医者\n行く", "2026-12-17T15:00:00+09:00"))
        assertTrue(RemindRules.invalid("\u202e歯医者", "2026-12-17T15:00:00+09:00"))
        assertTrue(RemindRules.invalid("x".repeat(101), "2026-12-17T15:00:00+09:00"))
        assertTrue(RemindRules.invalid("", "2026-12-17T15:00:00+09:00"))
    }

    @Test
    fun `asked too often`() {
        assertFalse(RemindRules.tooOften(emptyList(), 0))
        assertTrue(RemindRules.tooOften(listOf(1_000), 5_000))
        assertFalse(RemindRules.tooOften(listOf(1_000), 11_000))
        assertTrue(RemindRules.tooOften(listOf(1_000, 12_000, 23_000), 34_000))
        assertFalse(RemindRules.tooOften(listOf(1_000, 12_000, 23_000), 61_001))
    }
}

class AppViewTest {
    @Test
    fun `the WebView's version`() {
        assertEquals(120, AppView.majorOf("120.0.6099.230"))
        assertNull(AppView.majorOf("dev"))
        assertNull(AppView.majorOf(null))
    }

    @Test
    fun `the shell runs the app in a sandbox of scripts only, under the CSP, with no bridge of Java`() {
        val shell = File(REPO, "android/app/src/main/assets/app-shell.html").readText()
        assertTrue(shell.contains("frame.setAttribute('sandbox', 'allow-scripts');"))
        assertFalse(shell.contains("allow-same-origin"))
        assertTrue(shell.contains("script-src 'unsafe-inline' 'unsafe-eval'"))
        assertTrue(shell.contains("connect-src 'none'"))
        assertTrue(shell.contains("<meta http-equiv=\"x-dns-prefetch-control\" content=\"off\">"))
        val sources = File(REPO, "android/app/src").walkTopDown().filter { it.extension == "kt" && "test" !in it.path.split(File.separatorChar) }
        for (f in sources) assertFalse(f.name, f.readText().contains("addJavascriptInterface("))
    }
}

class AppDoorTest {
    private lateinit var server: MockWebServer
    private lateinit var door: AppDoor
    private var link: Link? = null

    @Before
    fun start() {
        server = MockWebServer()
        server.start()
        link = Link(server.url("/").toString().trimEnd('/'), "t0k")
        door = AppDoor(OkHttpClient()) { link }
    }

    @After
    fun stop() = server.shutdown()

    private fun answer(code: Int, body: Any) =
        server.enqueue(MockResponse().setResponseCode(code).setBody(body.toString()))

    @Test
    fun `the app and its values, with the token, from the host itself`() {
        answer(200, APPS.getJSONObject("doc").getJSONObject("response"))
        answer(200, APPS.getJSONObject("kv").getJSONObject("response"))
        val doc = door.doc("a_k3f9x2m1") as AppDoor.Got.Ok
        assertEquals(3, doc.value.version)
        val kv = door.kv("a_k3f9x2m1") as AppDoor.Got.Ok
        assertEquals(1, kv.value.getJSONArray("items").length())
        val first = server.takeRequest()
        assertEquals("GET", first.method)
        assertEquals("/v1/apps/a_k3f9x2m1", first.path)
        assertEquals("Bearer t0k", first.getHeader("Authorization"))
        assertEquals("/v1/apps/a_k3f9x2m1/kv", server.takeRequest().path)
    }

    @Test
    fun `values written back, and the PC's refusals`() {
        answer(200, APPS.getJSONObject("kvPut").getJSONObject("response"))
        assertEquals(AppDoor.Got.Ok(Unit), door.put("a_k3f9x2m1", """{"set":{"a":1}}"""))
        val put = server.takeRequest()
        assertEquals("PUT", put.method)
        assertEquals("""{"set":{"a":1}}""", put.body.readUtf8())
        val tooLarge = APPS.getJSONObject("kvPut").getJSONObject("tooLarge")
        answer(tooLarge.getInt("status"), tooLarge.getJSONObject("body"))
        assertEquals(AppDoor.Got.No("too_large"), door.put("a_k3f9x2m1", """{"set":{"a":1}}"""))
        for ((code, error, why) in listOf(
            Triple(404, "unknown", "unknown"),
            Triple(404, "no_memory", "no-memory"),
            Triple(404, "no_route", "none"),
            Triple(401, "unauthorized", "removed"),
            Triple(502, "", "lost"),
        )) {
            answer(code, JSONObject().put("error", error))
            assertEquals(AppDoor.Got.No(why), door.doc("a_k3f9x2m1"))
        }
        // A tunnel's 404 has no word of the PC's.
        server.enqueue(MockResponse().setResponseCode(404).setBody("Not Found"))
        assertEquals(AppDoor.Got.No("lost"), door.doc("a_k3f9x2m1"))
        // No request for what is not an app's id, or without a PC.
        val before = server.requestCount
        assertEquals(AppDoor.Got.No("unknown"), door.doc("../state"))
        link = null
        assertEquals(AppDoor.Got.No("removed"), door.kv("a_k3f9x2m1"))
        assertEquals(before, server.requestCount)
    }
}
