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
    fun `the total is kept as values come and go, and a refused write changes nothing`() {
        val kv = KvCopy(JSONObject("""{"a":"xyz"}"""))
        assertEquals(1 + 5, kv.total)
        assertNull(kv.write(mapOf("a" to "1", "bb" to "[1,2]")))
        assertEquals(1 + 1 + 2 + 5, kv.total)
        assertNull(kv.write(mapOf("a" to null)))
        assertEquals(2 + 5, kv.total)
        assertEquals("too_large", kv.write(mapOf("c" to "1", "d" to "\"${"x".repeat(16_383)}\"")))
        assertEquals(2 + 5, kv.total)
        assertNull(kv.get("c"))
    }

    @Test
    fun `values are counted as the shell writes them, not as Android's org json does`() {
        // Android's JSONStringer writes / as \/ (one byte more each) and 1.0 as 1.0: the shell's
        // JSON.stringify writes a/b and 1. The host counts the shell's text.
        val android = """{"u":"a\/b","n":1.0}"""
        val kv = FromShell.read("""{"t":"kv","id":1,"set":{"u":"a/b","n":1.0}}""") as FromShell.Kv
        assertEquals("\"a/b\"", kv.set["u"])
        assertEquals("1", kv.set["n"])
        val copy = KvCopy(JSONObject(android))
        assertEquals("\"a/b\"", copy.get("u"))
        assertEquals(1 + 5 + 1 + 1, copy.total)
        // A value just at the limit with slashes in it: within it, as the shell counts.
        val slashes = "\"${"/".repeat(AppRules.VALUE_MAX - 2)}\""
        assertNull(KvCopy(JSONObject()).write(mapOf("s" to slashes)))
        val read = FromShell.read("""{"t":"kv","id":2,"set":{"s":${slashes}}}""") as FromShell.Kv
        assertEquals(AppRules.VALUE_MAX, AppRules.utf8(read.set.getValue("s")!!))
    }
}

class KvSavedTest {
    @Test
    fun `each id is answered by the bodies its keys went in`() {
        val batch = KvBatch()
        val big = "\"${"あ".repeat(5_000)}\""
        for (i in 0 until 4) batch.add(i + 1, mapOf("k$i" to big))
        batch.add(9, mapOf("k1" to big, "k3" to big))
        val taken = batch.take()
        assertEquals(2, taken.bodies.size)
        val first = taken.bodies[0].set.keys
        // The first body stored, the second refused.
        val answers = taken.answers(1, "lost")
        for (i in 0 until 4) assertEquals("k$i", if ("k$i" in first) null else "lost", answers[i + 1])
        assertEquals(if (first.containsAll(listOf("k1", "k3"))) null else "lost", answers[9])
        assertTrue(answers.values.any { it == null } && answers.values.any { it == "lost" })
        assertTrue(taken.answers(2, "lost").values.all { it == null })
        assertTrue(taken.answers(0, "too_large").values.all { it == "too_large" })
    }

    @Test
    fun `what the PC did not store leaves the copy, unless written again since`() {
        val kv = KvCopy(JSONObject("""{"a":1}"""))
        assertNull(kv.write(mapOf("a" to "2", "b" to "3")))
        val at = mapOf("a" to kv.version("a"), "b" to kv.version("b"))
        kv.undo(at)
        assertEquals("1", kv.get("a"))
        assertNull(kv.get("b"))
        assertEquals(1 + 1, kv.total)
        // Stored: kept. Written again before the PC's no: the later write stays.
        assertNull(kv.write(mapOf("a" to "4")))
        kv.stored(mapOf("a" to "4"))
        assertNull(kv.write(mapOf("a" to "5")))
        val five = mapOf("a" to kv.version("a"))
        assertNull(kv.write(mapOf("a" to "6")))
        kv.undo(five)
        assertEquals("6", kv.get("a"))
        kv.undo(mapOf("a" to kv.version("a")))
        assertEquals("4", kv.get("a"))
        assertEquals(1 + 1, kv.total)
    }

    @Test
    fun `the host asks the shell to send what waits, and the shell says it has`() {
        assertEquals(FromShell.Flushed, FromShell.read("""{"t":"flushed"}"""))
        assertEquals("flush", JSONObject(ToShell.flush()).getString("t"))
    }
}

class JsJsonTest {
    @Test
    fun `strings as JSON stringify writes them`() {
        assertEquals("\"a/b\"", JsJson.write("a/b"))
        assertEquals("\"\\u0001\\n\\t\\\"\\\\\"", JsJson.write("\u0001\n\t\"\\"))
        assertEquals("\"\u2028あ😀\"", JsJson.write("\u2028あ😀"))
        // Half a pair, as \udxxx.
        assertEquals("\"\\ud800x\"", JsJson.write("\ud800x"))
        assertEquals("""{"a":[1,"x",null,true]}""", JsJson.write(JSONObject("""{"a":[1,"x",null,true]}""")))
    }

    @Test
    fun `numbers as Number toString writes them`() {
        val cases = listOf(
            0.1 to "0.1", 1.0 to "1", -0.0 to "0", 1e20 to "100000000000000000000", 1e21 to "1e+21",
            1.5e300 to "1.5e+300", 1e-7 to "1e-7", 0.000001 to "0.000001", 123.456 to "123.456",
            -2.5 to "-2.5", Double.NaN to "null", Double.POSITIVE_INFINITY to "null",
        )
        for ((d, js) in cases) assertEquals("$d", js, JsJson.number(d, null))
        assertEquals("123456789012", JsJson.number(123456789012.0, "123456789012"))
        assertEquals("""{"n":150}""", JsJson.write(JSONObject("""{"n":150}""")))
    }
}

class FloodTest {
    @Test
    fun `more than so many a second is a flood`() {
        // Above what the shell can let through in a second (50 at once, 50 a second, 32 spare for closing).
        assertTrue(AppRules.FLOOD_PER_S >= 50 + 50 + 32 + 10)
        val flood = Flood(60)
        for (i in 0 until 60) assertFalse(flood.hit(1_000L + i))
        assertTrue(flood.hit(1_500))
        assertFalse(Flood(60).also { f -> repeat(60) { f.hit(0) } }.hit(1_000))
    }

    @Test
    fun `saved values go in batches within 32 KiB, the latest of each`() {
        val batch = KvBatch()
        batch.add(1, mapOf("a" to "1"))
        batch.add(2, mapOf("a" to "2", "b" to null))
        val (one, ids) = batch.take()
        assertEquals(listOf("""{"set":{"a":2,"b":null}}"""), one.map { it.text })
        assertEquals(listOf(1, 2), ids.keys.toList())
        assertTrue(batch.isEmpty)
        val big = "\"${"あ".repeat(5_000)}\""
        for (i in 0 until 16) batch.add(10 + i, mapOf("k$i" to big))
        val (bodies, _) = batch.take()
        assertTrue(bodies.size > 1)
        val keys = mutableListOf<String>()
        for (body in bodies) {
            assertTrue(body.text.toByteArray().size <= AppRules.PUT_MAX)
            keys += JSONObject(body.text).getJSONObject("set").keys().asSequence().toList()
            assertEquals(body.set.keys, JSONObject(body.text).getJSONObject("set").keys().asSequence().toSet())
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
        assertEquals("歯医者", AppRules.appText("[画面からリマインドを入れた]歯医者"))
        assertEquals("x", AppRules.appText("[ツールの操作]x"))
        // As the PC's appLine: full-width brackets, spaces inside 操作, the PC's own notes.
        assertEquals("x", AppRules.appText("［道具の操作］x"))
        assertEquals("x", AppRules.appText("[道具の 操\u3000作 ]x"))
        assertEquals("a b", AppRules.appText("a [道具ができた] b"))
        assertEquals("a", AppRules.appText("a［ 画 面 から入れた］"))
        assertEquals("[メモ] x", AppRules.appText("[メモ] x"))
        // JavaScript's white space, U+3000 too: one space, none at the ends.
        assertEquals("a b", AppRules.appText("\u3000a\u3000\u3000\u00a0b\u3000"))
        assertEquals("a b", AppRules.oneLine("a\u3000 \u2003b", 200))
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
        val now = java.time.Instant.parse("2026-12-16T00:00:00Z")
        assertEquals("12月17日(木) 15:00", RemindRules.label("2026-12-17T15:00:00+09:00", tokyo, now))
        assertEquals("12月17日(木) 15:00\n『歯医者』", RemindRules.message("歯医者", "2026-12-17T06:00:00Z", tokyo, now))
        // Not this year: with its year.
        assertEquals("2027年1月5日(火) 9:00", RemindRules.label("2027-01-05T09:00:00+09:00", tokyo, now))
        // The rule of remindText: spaces inside stay, none at the ends (JavaScript's, U+3000 too).
        assertFalse(RemindRules.invalid("歯医者  行く", "2026-12-17T15:00:00+09:00"))
        assertTrue(RemindRules.invalid(" 歯医者", "2026-12-17T15:00:00+09:00"))
        assertTrue(RemindRules.invalid("歯医者\u3000", "2026-12-17T15:00:00+09:00"))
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
    fun `the WebView makes data and blob itself, and only the frame's srcdoc or blank may load`() {
        assertTrue(AppView.ownBytes("data"))
        assertTrue(AppView.ownBytes("blob"))
        assertFalse(AppView.ownBytes("https"))
        assertFalse(AppView.ownBytes(null))
        assertTrue(AppView.frameMayLoad(false, "about:srcdoc"))
        assertTrue(AppView.frameMayLoad(false, "about:blank"))
        assertFalse(AppView.frameMayLoad(true, "about:srcdoc"))
        assertFalse(AppView.frameMayLoad(false, "https://shino-app.invalid/"))
        assertFalse(AppView.frameMayLoad(false, "data:text/html,x"))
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
        val tunnel = door.doc("a_k3f9x2m1")
        assertEquals(AppDoor.Got.No("lost"), tunnel)
        // It says what it was, for the page (src/native/apps.ts, readLost).
        assertEquals("http:404", (tunnel as AppDoor.Got.No).detail)
        // No request for what is not an app's id, or without a PC.
        val before = server.requestCount
        assertEquals(AppDoor.Got.No("unknown"), door.doc("../state"))
        link = null
        assertEquals(AppDoor.Got.No("removed"), door.kv("a_k3f9x2m1"))
        assertEquals(before, server.requestCount)
    }
}
