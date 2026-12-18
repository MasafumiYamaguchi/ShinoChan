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
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

// The trust screen's rules (Trust.kt, Sends.kt), against the PC's wire fixture that the page's
// tests read too (src/__tests__/fixtures/phone-trust-v1.json, the PC's own byte for byte): the
// kind table, the hash, the slots of every case, the note's rule, the answers, the ticket.

private val REPO = generateSequence(File("").absoluteFile) { it.parentFile }
    .first { File(it, "src/__tests__/places.json").exists() }
private val TRUST = JSONObject(File(REPO, "src/__tests__/fixtures/phone-trust-v1.json").readText())
private val PC = TRUST.getJSONObject("table").getJSONObject("send")
private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
private fun JSONArray.strings() = (0 until length()).map { getString(it) }
private val CASES = TRUST.getJSONArray("cases").objects()

class TrustTableTest {
    @Test
    fun `the send kind is the PC's - slots, headings, conditions, order, actions' places`() {
        assertEquals(1, TRUST.getInt("v"))
        assertEquals(TrustRules.KINDS.toList(), TRUST.getJSONArray("kinds").strings())
        assertEquals(PC.getString("title"), TrustTable.TITLE)
        val slots = PC.getJSONArray("slots").objects().map {
            TrustTable.Slot(it.getString("slot"), it.getString("heading"), it.getString("when"), it.optString("frame").ifEmpty { null })
        }
        assertEquals(slots, TrustTable.SEND_SLOTS)
        assertEquals(PC.getString("actionsWhile"), TrustTable.ACTIONS_WHILE)
        assertEquals(
            PC.getJSONArray("actions").objects().map {
                TrustTable.Action(it.getString("action"), it.getString("label"), it.getString("again"), it.getString("tone"), it.getString("place"))
            },
            TrustTable.SEND_ACTIONS,
        )
        assertEquals(TRUST.getJSONObject("routes").getString("kind"), TrustRules.KIND.pattern)
        assertEquals(TRUST.getJSONObject("routes").getString("id"), SendRules.ID.pattern)
        assertEquals(TRUST.getString("can"), "trust=1")
    }

    @Test
    fun `the kinds the host tells the page (ShinoTrust kinds) are the fixture's, approve among them`() {
        assertEquals(TRUST.getJSONArray("kinds").strings().sorted().joinToString(","), TrustRules.kindsWire())
        assertEquals("approve,send", TrustRules.kindsWire())
    }
}

class TrustSlotsTest {
    @Test
    fun `every case - the hash of the bytes as they came, and its slots and lines in order`() {
        assertEquals(6, CASES.size)
        for (c in CASES) {
            val name = c.getString("name")
            val d = c.getJSONObject("detail")
            assertTrue(name, SendRules.matches(d.getString("canonical"), d.getString("hash")))
            val got = SendDoor.readTrusted("send", d.getString("id"), 200, d.toString()) as SendDoor.Trusted
            val mail = SendRules.read(got.canonical)!!
            val slots = TrustSlots.send(mail, got.state, got.leftMs)
            val want = c.getJSONArray("slots").objects()
            assertEquals(name, want.map { it.getString("slot") }, slots.map { it.slot })
            assertEquals(name, want.map { it.getString("heading") }, slots.map { it.heading })
            assertEquals(name, want.map { it.optString("frame").ifEmpty { null } }, slots.map { it.frame })
            assertEquals(name, want.map { it.getJSONArray("lines").strings() }, slots.map { it.lines })
        }
    }

    @Test
    fun `a reply only with the mail it answers, a threadId alone is a new mail`() {
        val onlyThread = CASES.first { it.getString("name").contains("only a thread id") }.getJSONObject("detail")
        assertFalse(SendRules.read(onlyThread.getString("canonical"))!!.reply)
        val reply = CASES[1].getJSONObject("detail")
        assertTrue(SendRules.read(reply.getString("canonical"))!!.reply)
    }

    @Test
    fun `the time left - whole minutes up, from the PC's own clock, never below 0`() {
        assertEquals(30L, TrustSlots.minutesLeft(29 * 60_000L + 30_000))
        assertEquals(1L, TrustSlots.minutesLeft(30_000))
        assertEquals(1L, TrustSlots.minutesLeft(1))
        assertEquals(0L, TrustSlots.minutesLeft(0))
        assertEquals(0L, TrustSlots.minutesLeft(-30_000))
        // The PC's now, not the phone's: an answer read on a phone whose clock is an hour off
        // says the same.
        val d = CASES[0].getJSONObject("detail")
        val got = SendDoor.readTrusted("send", d.getString("id"), 200, d.toString()) as SendDoor.Trusted
        assertEquals(29 * 60_000L + 30_000, got.leftMs)
    }

    @Test
    fun `every state's words are the PC's`() {
        val states = PC.getJSONObject("states")
        for (state in states.keys()) assertEquals(state, states.getString(state), TrustSlots.stateLine(state))
        assertEquals(SendRules.STATES, states.keys().asSequence().toSet())
        assertEquals(PC.getString("stateOther").replace("{state}", "later"), TrustSlots.stateLine("later"))
    }

    @Test
    fun `a state not known is not shown as waiting`() {
        assertEquals(SendWords.WAITING, TrustSlots.stateLine("waiting"))
        assertEquals("送信できない状態です（state: later）", TrustSlots.stateLine("later"))
        for (state in SendRules.STATES - "waiting") assertNotEquals(SendWords.WAITING, TrustSlots.stateLine(state))
    }
}

class TrustNoteTest {
    @Test
    fun `the note's rule is the PC's, every case`() {
        val note = TRUST.getJSONObject("note")
        assertEquals(note.getInt("max"), TrustNote.MAX)
        assertEquals(note.getString("frame"), TrustNote.FRAME)
        assertEquals(note.getJSONArray("words").strings(), TrustNote.WORDS)
        assertEquals(note.getJSONArray("loanwords").strings(), TrustNote.LOANWORDS)
        assertEquals(note.getJSONArray("latin").strings(), TrustNote.LATIN)
        val cases = note.getJSONArray("cases").objects()
        assertTrue(cases.size > 60)
        for (c in cases) {
            val want = if (c.isNull("why")) null else c.getString("why")
            assertEquals(c.getString("note"), want, TrustNote.why(c.getString("note")))
        }
        assertEquals("前後に空白", TrustNote.shown("  前後に空白  "))
        assertNull(TrustNote.shown("確かめました"))
        assertNull(TrustNote.shown(null))
    }

    @Test
    fun `80 code points are a note, 81 are not, a surrogate pair is one`() {
        val eighty = "あ".repeat(79) + "𠮷"
        assertEquals(81, eighty.length)
        assertNull(TrustNote.why(eighty))
        assertEquals("too_long", TrustNote.why("あ$eighty"))
        assertNull(TrustNote.why("あ".repeat(80)))
        assertEquals("too_long", TrustNote.why("あ".repeat(81)))
    }

    @Test
    fun `JavaScript's trim, and pictographs that are not So`() {
        assertEquals("x", TrustNote.trim("\ufeff\u3000\u00a0x\u2028\t"))
        // Not white space to JavaScript.
        assertEquals("\u001Cx", TrustNote.trim("\u001Cx"))
        for (p in listOf("ℹ", "‼", "↔", "〰")) assertEquals(p, "symbol", TrustNote.why("あ$p"))
    }
}

class TrustAnswerTest {
    // What the host's act() comes to for each answer of the PC (the same in trust.test.tsx).
    private val answer = mapOf(
        "conflict:not_waiting" to "not_waiting",
        "conflict:unknown" to "was_unknown",
        "conflict:already_sent" to "already_sent",
        "conflict:other" to "not_waiting",
        "status:400" to "bad_request",
        "status:404" to "no_send",
        "status:412" to "hash_mismatch",
        "status:429" to "day_limit",
        "status:503" to "starting",
    )
    private val error = mapOf(400 to "bad_request", 404 to "no_send", 412 to "hash_mismatch", 429 to "day_limit", 503 to "starting")

    @Test
    fun `every answer of the PC is read as its own, and has its words with its status`() {
        val answers = PC.getJSONObject("answers")
        val keys = answers.getJSONObject("conflict").keys().asSequence().map { "conflict:$it" } +
            answers.getJSONObject("status").keys().asSequence().map { "status:$it" }
        assertEquals(answer.keys, keys.toSet())
        for ((key, outcome) in answer) {
            val (kind, what) = key.split(":")
            val (code, body) = if (kind == "conflict") {
                409 to JSONObject().put("why", if (what == "other") "mystery" else what)
            } else {
                what.toInt() to JSONObject().put("error", error.getValue(what.toInt()))
            }
            assertEquals(key, outcome, SendDoor.readSent(code, body.toString()))
            val words = SendWords.outcome(outcome)
            assertTrue("$key $words", words.contains("HTTP $code"))
            assertEquals(key, answers.getJSONObject(kind).getString(what), words)
        }
        // What an act came to, in SendActivity's words too: the PC's, {detail} filled.
        val outcomes = PC.getJSONObject("outcomes")
        val detail = "接続タイムアウト（SocketTimeoutException）"
        for (what in outcomes.keys()) {
            val want = outcomes.getString(what).replace("{detail}", detail)
            val got = when (what) {
                "lost" -> SendWords.outcome("lost", detail)
                "cancel_lost" -> SendWords.cancelLost(detail)
                "obscured" -> SendWords.OBSCURED
                "sending_lost" -> SendWords.SENDING_LOST
                // The page's only (src/a2ui/trust.ts).
                "app_open", "stale" -> continue
                else -> SendWords.outcome(what)
            }
            assertEquals(what, want, got)
        }
        assertEquals(outcomes.getString("cancel_lost").replace("{detail}", "応答がありません"), SendWords.cancelLost())
        // A 409 says its why, or its error.
        assertEquals("already_sent", SendDoor.readSent(409, """{"error":"already_sent"}"""))
        assertEquals("lost", SendDoor.readSent(503, "{}"))
    }

    @Test
    fun `the trust route's own answers`() {
        val id = CASES[0].getJSONObject("detail").getString("id")
        fun read(code: Int, body: String) = SendDoor.readTrusted("send", id, code, body)
        assertEquals(SendDoor.Fetched.No("removed"), read(401, """{"error":"unauthorized"}"""))
        assertEquals(SendDoor.Fetched.No("none"), read(404, """{"error":"no_route"}"""))
        assertEquals(SendDoor.Fetched.No("no_kind"), read(404, """{"error":"no_kind"}"""))
        assertEquals(SendDoor.Fetched.No("no_send"), read(404, """{"error":"no_send"}"""))
        assertEquals(SendDoor.Fetched.No("starting"), read(503, """{"error":"starting"}"""))
        // A tunnel's 404 has no word of the PC's: not an older PC.
        assertEquals(SendDoor.Fetched.No("lost"), read(404, ""))
        assertEquals(SendDoor.Fetched.No("lost"), read(502, "{}"))
        val routes = TRUST.getJSONObject("routes").getJSONArray("errors").objects().map { it.getInt("status") to it.getString("error") }
        for ((code, err) in routes) assertNotEquals(err, SendDoor.Fetched.No("lost"), read(code, JSONObject().put("error", err).toString()))
        // Not of the shape, or not the one asked for.
        val d = CASES[0].getJSONObject("detail")
        fun with(change: JSONObject.() -> Unit) = JSONObject(d.toString()).apply(change).toString()
        for (bad in listOf(
            with { put("v", 2) },
            with { put("kind", "pay") },
            with { put("id", "other") },
            with { put("state", "later") },
            with { put("now", "soon") },
            with { remove("expiresAt") },
            with { put("note", 3) },
            with { remove("hash") },
        )) assertEquals(bad, SendDoor.Fetched.No("lost"), read(200, bad))
        // A note of null is none.
        assertNull((read(200, d.toString()) as SendDoor.Trusted).note)
        assertEquals("3 通のうちの 1 通目です", (SendDoor.readTrusted("send", CASES[1].getJSONObject("detail").getString("id"), 200, CASES[1].getJSONObject("detail").toString()) as SendDoor.Trusted).note)
    }

    @Test
    fun `a send's notice with its trust pointer opens its screen`() {
        val notice = Notice.read(TRUST.getJSONObject("notice").toString())!!
        assertEquals("send", notice.kind)
        assertEquals(TRUST.getJSONObject("notice").getJSONObject("trust").getString("id"), Looks.sendOf(notice))
        val push = TRUST.getJSONObject("notice").getJSONObject("push")
        val signal = Signal.of(push.keys().asSequence().associateWith { push.getString(it) })!!
        assertEquals(notice.id, Looks.sendOf(signal))
    }
}

class TrustTicketTest {
    @Test
    fun `one ticket per opening, an older one is no good, and A's does not reach B`() {
        val tickets = TrustTickets()
        val a = tickets.issue("send", "mail-a", "h".repeat(64))
        assertEquals(a, tickets.of(a.value))
        // Opened again: the same mail, a new ticket.
        val again = tickets.issue("send", "mail-a", "h".repeat(64))
        assertNull(tickets.of(a.value))
        assertNotEquals(a.value, again.value)
        val b = tickets.issue("send", "mail-b", "g".repeat(64))
        assertNull(tickets.of(again.value))
        assertEquals("mail-b", tickets.of(b.value)!!.id)
        tickets.drop()
        assertNull(tickets.of(b.value))
        assertNull(tickets.now())
    }

    @Test
    fun `the requestId is the send's, whatever the ticket`() {
        val tickets = TrustTickets()
        val first = tickets.issue("send", "t-trust-a", "h".repeat(64))
        val r1 = SendRequests.of(first.id)
        val second = tickets.issue("send", "t-trust-a", "h".repeat(64))
        assertEquals(r1, SendRequests.of(second.id))
        // And SendActivity's, for the same send.
        assertEquals(r1, SendRequests.of("t-trust-a", "from-a-saved-state"))
    }
}

class TrustRelayTest {
    @Test
    fun `a notification opens the trust screen through a relay no other app can start, with the process's pass`() {
        val manifest = File(REPO, "android/app/src/main/AndroidManifest.xml").readText()
        val relay = Regex("""<activity\s+android:name="\.TrustRelay"[^>]*>""").find(manifest)!!.value
        assertTrue(relay, relay.contains("android:exported=\"false\""))
        // Not the root of the app's task: ShinoChan stays in the recent apps.
        assertTrue(relay, relay.contains("android:taskAffinity=\"\""))
        // From the recent apps, the old intent gives no new pass.
        val code = File(REPO, "android/app/src/main/java/dev/shinochan/app/TrustRelay.kt").readText()
        assertTrue(code.contains("FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0"))
        val notices = File(REPO, "android/app/src/main/java/dev/shinochan/app/Notices.kt").readText()
        assertTrue(notices.contains("TrustRelay.intent("))
        assertFalse(notices.contains("putExtra(MainActivity.TRUST"))
        assertTrue(TrustPass.ok(TrustPass.value))
        assertFalse(TrustPass.ok(null))
        assertFalse(TrustPass.ok(""))
        assertFalse(TrustPass.ok(java.util.UUID.randomUUID().toString()))
    }
}

class TrustDoorTest {
    private lateinit var server: MockWebServer
    private lateinit var door: SendDoor

    @Before
    fun start() {
        server = MockWebServer().apply { start() }
        val base = server.url("/").toString().trimEnd('/')
        door = SendDoor(OkHttpClient()) { Link(base, "t0k") }
    }

    @After
    fun stop() = server.shutdown()

    @Test
    fun `reads the PC's record with GET, the token and no confirm mark`() {
        val d = CASES[1].getJSONObject("detail")
        server.enqueue(MockResponse().setBody(d.toString()))
        val got = door.trust("send", d.getString("id")) as SendDoor.Trusted
        assertEquals(d.getString("canonical"), got.canonical)
        val asked = server.takeRequest()
        assertEquals("GET", asked.method)
        assertEquals("/v1/trust/send/${d.getString("id")}", asked.path)
        assertEquals("Bearer t0k", asked.getHeader("Authorization"))
        assertNull(asked.getHeader("X-Shino-Surface"))
        // Not a kind or an id: not asked.
        assertEquals(SendDoor.Fetched.No("no_send"), door.trust("../sends", "x"))
        assertEquals(SendDoor.Fetched.No("no_send"), door.trust("send", "../x"))
        assertEquals(1, server.requestCount)
        server.enqueue(MockResponse().setResponseCode(404).setBody("""{"error":"no_route"}"""))
        assertEquals(SendDoor.Fetched.No("none"), door.trust("send", d.getString("id")))
    }

    @Test
    fun `answers a call the PC holds with POST, the confirm mark and its hash, reads every answer`() {
        val c = TRUST.getJSONObject("approve").getJSONArray("cases").objects()[0].getJSONObject("detail")
        val id = c.getString("id")
        val turn = "4f6c1d2e-8a9b-4c3d-9e0f-112233445566"
        server.enqueue(MockResponse().setResponseCode(202).setBody("{\"turnId\":\"$turn\",\"answer\":\"yes\"}"))
        assertEquals("approved:$turn", door.approve(id, c.getString("hash"), "yes"))
        val asked = server.takeRequest()
        assertEquals("POST", asked.method)
        assertEquals("/v1/approvals/$id", asked.path)
        assertEquals("confirm", asked.getHeader("X-Shino-Surface"))
        assertEquals(JSONObject().put("answer", "yes").put("hash", c.getString("hash")).toString(), asked.body.readUtf8())
        // Sent again: the PC's 200 with the first answer's turn.
        server.enqueue(MockResponse().setBody("{\"turnId\":\"$turn\",\"answer\":\"no\"}"))
        assertEquals("declined:$turn", door.approve(id, c.getString("hash"), "yes"))
        for ((code, body, want) in listOf(
            Triple(410, "{\"error\":\"gone\"}", "expired"),
            Triple(412, "{\"error\":\"hash_mismatch\"}", "hash_mismatch"),
            Triple(409, "{\"error\":\"busy\"}", "answering"),
            Triple(423, "{\"error\":\"sleeping\"}", "sleeping"),
            Triple(503, "{\"error\":\"starting\"}", "starting"),
            Triple(400, "{\"error\":\"bad_request\"}", "bad_request"),
            Triple(401, "{\"error\":\"unauthorized\"}", "removed"),
            Triple(404, "{\"error\":\"no_route\"}", "none"),
            Triple(202, "{\"turnId\":\"x\",\"answer\":\"yes\"}", "lost"),
            Triple(500, "{}", "lost"),
        )) {
            server.enqueue(MockResponse().setResponseCode(code).setBody(body))
            assertEquals("$code $body", want, door.approve(id, c.getString("hash"), "no"))
        }
        assertEquals("HTTP 500", door.lostDetail)
        assertEquals("bad_request", door.approve(id, c.getString("hash"), "maybe"))
        // Its record: 410 is gone.
        server.enqueue(MockResponse().setResponseCode(410).setBody("{\"error\":\"gone\"}"))
        assertEquals(SendDoor.Fetched.No("expired"), door.trust("approve", id))
    }
}

class ApproveTableTest {
    private val pc = TRUST.getJSONObject("table").getJSONObject("approve")

    @Test
    fun `the approve kind is the PC's - slots, actions, words, every case`() {
        assertEquals(pc.getString("title"), TrustTable.APPROVE_TITLE)
        assertEquals(
            pc.getJSONArray("slots").objects().map {
                TrustTable.Slot(it.getString("slot"), it.getString("heading"), it.getString("when"), it.optString("frame").ifEmpty { null })
            },
            TrustTable.APPROVE_SLOTS,
        )
        assertEquals(
            pc.getJSONArray("actions").objects().map {
                TrustTable.Action(it.getString("action"), it.getString("label"), it.getString("again"), it.getString("tone"), it.getString("place"))
            },
            TrustTable.APPROVE_ACTIONS,
        )
        assertEquals(pc.getJSONObject("states").getString("waiting"), ApproveRules.WAITING)
        assertEquals(pc.getString("stateOther").replace("{state}", "x"), ApproveRules.stateOf("x"))
        for (c in TRUST.getJSONObject("approve").getJSONArray("cases").objects()) {
            val d = c.getJSONObject("detail")
            assertTrue(SendRules.matches(d.getString("canonical"), d.getString("hash")))
            val t = SendDoor.readTrusted("approve", d.getString("id"), 200, d.toString()) as SendDoor.Trusted
            val card = ApproveRules.read(t.canonical)!!
            val want = c.getJSONArray("slots").objects().map {
                TrustSlot(it.getString("slot"), it.getString("heading"), it.getJSONArray("lines").strings(), it.optString("frame").ifEmpty { null })
            }
            assertEquals(c.getString("name"), want, TrustSlots.approve(card, t.state, t.leftMs))
        }
        // The PC's answers, as this host names them (the page's trust.test.tsx says the same).
        val held = setOf("answering", "sleeping", "starting")
        assertEquals(held, TrustMachine.HELD)
    }
}

