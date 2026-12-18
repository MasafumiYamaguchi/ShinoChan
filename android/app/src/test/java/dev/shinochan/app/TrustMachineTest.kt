package dev.shinochan.app

import java.io.File
import java.security.MessageDigest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// TrustMachine's decisions (TrustHost runs them on Android), with a fake Android: its own
// clock and timers, the PC's answers given by hand, the window's and the mini-app box's state
// kept. The values are the PC's fixture's (src/__tests__/fixtures/phone-trust-v1.json).

private val FIXTURE = JSONObject(
    File(
        generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "src/__tests__/places.json").exists() },
        "src/__tests__/fixtures/phone-trust-v1.json",
    ).readText(),
)
private val DETAILS = (0 until FIXTURE.getJSONArray("cases").length()).map {
    FIXTURE.getJSONArray("cases").getJSONObject(it).getJSONObject("detail")
}

private fun trusted(n: Int, state: String? = null): SendDoor.Trusted {
    val d = JSONObject(DETAILS[n].toString())
    if (state != null) d.put("state", state)
    return SendDoor.readTrusted("send", d.getString("id"), 200, d.toString()) as SendDoor.Trusted
}

private fun idOf(n: Int) = DETAILS[n].getString("id")

private fun sha256(text: String) =
    MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

private class FakePorts : TrustPorts {
    var now = 10_000L
    var alive = true
    var appsOpen = false
    var appsShut = 0
    var blocked = false
    var secureOn = false
    var hidden = false
    var canHide = true
    val hideCalls = mutableListOf<Boolean>()
    val page = mutableListOf<JSONObject>()
    val fallbacks = mutableListOf<String>()
    val onPage = mutableListOf<String>()

    class Fetch(val kind: String, val id: String, val back: (SendDoor.Fetched, Long, String) -> Unit)
    class Act(val id: String, val hash: String?, val requestId: String?, val back: (String, String) -> Unit, val answer: String? = null)
    class Timer(val at: Long, val run: () -> Unit) {
        var gone = false
    }

    val fetches = ArrayDeque<Fetch>()
    val acts = ArrayDeque<Act>()
    private val timers = mutableListOf<Timer>()

    override fun uptime() = now
    override fun elapsed() = now
    override fun fetch(kind: String, id: String, back: (SendDoor.Fetched, Long, String) -> Unit) {
        fetches.addLast(Fetch(kind, id, back))
    }
    override fun send(id: String, hash: String, requestId: String, back: (String, String) -> Unit) {
        acts.addLast(Act(id, hash, requestId, back))
    }
    override fun cancel(id: String, back: (String, String) -> Unit) {
        acts.addLast(Act(id, null, null, back))
    }
    override fun approve(id: String, hash: String, answer: String, back: (String, String) -> Unit) {
        acts.addLast(Act(id, hash, null, back, answer))
    }
    override fun later(ms: Long, run: () -> Unit): () -> Unit {
        val t = Timer(now + ms, run)
        timers += t
        return { t.gone = true }
    }
    override fun toPage(message: String) {
        page += JSONObject(message)
    }
    override fun openOnPage(kind: String, id: String) {
        onPage += "$kind/$id"
    }
    override fun fallback(id: String) {
        fallbacks += id
    }
    override fun alive() = alive
    override fun appsOpen() = appsOpen
    override fun appsShut() {
        appsShut++
        appsOpen = false
    }
    override fun appsBlocked(on: Boolean) {
        blocked = on
    }
    override fun secure() = secureOn
    override fun setSecure(on: Boolean) {
        secureOn = on
    }
    override fun hideOverlays(on: Boolean): Boolean {
        if (!canHide) return false
        hideCalls += on
        hidden = on
        return true
    }

    // Time goes by; the timers due run in order.
    fun advance(ms: Long) {
        val until = now + ms
        while (true) {
            val next = timers.filter { !it.gone && it.at <= until }.minByOrNull { it.at } ?: break
            next.gone = true
            now = next.at
            next.run()
        }
        now = until
    }

    fun answerFetch(got: SendDoor.Fetched, detail: String = "") = fetches.removeFirst().back(got, now, detail)
    fun answerAct(outcome: String, detail: String = "") = acts.removeFirst().back(outcome, detail)
    fun last(t: String) = page.lastOrNull { it.getString("t") == t }
    fun ticket() = last("show")!!.getString("ticket")
    fun armed() = last("armed")?.getBoolean("on") == true
}

class TrustMachineTest {
    private val ports = FakePorts()
    private val m = TrustMachine(ports)

    private fun results() = mutableListOf<String>()

    // Opened, its values came, drawn, the app in front: 「送信」 open after WAIT_MS.
    private fun openShown(n: Int = 0, front: Boolean = true): String {
        m.begin("send", idOf(n))
        ports.answerFetch(trusted(n))
        val ticket = ports.ticket()
        m.drawn(ticket)
        if (front) {
            m.resumed(true)
            m.focused(true)
        }
        ports.advance(SendRules.WAIT_MS)
        return ticket
    }

    private fun act(ticket: String, action: String = "send.confirm"): MutableList<String> {
        val got = results()
        m.act(ticket, action) { got += it }
        return got
    }

    // --- Falling back to SendActivity -----------------------------------------------------

    @Test
    fun `only an older PC opens SendActivity, with the guards off`() {
        m.begin("send", idOf(0))
        assertTrue(m.up)
        ports.answerFetch(SendDoor.Fetched.No("none"))
        assertEquals(listOf(idOf(0)), ports.fallbacks)
        assertEquals("fallback", ports.page.last().getString("t"))
        assertFalse(m.up)
        assertFalse(ports.secureOn)
        assertFalse(ports.blocked)
    }

    @Test
    fun `never on a hash that does not match, values not read, or a refusal`() {
        val good = trusted(0)
        val bad = listOf(
            good.copy(hash = "0".repeat(64)) to "hash_mismatch",
            good.copy(canonical = "{}", hash = sha256("{}")) to "unreadable",
            SendDoor.Fetched.No("no_send") to "no_send",
            SendDoor.Fetched.No("no_kind") to "no_kind",
            SendDoor.Fetched.No("starting") to "starting",
            SendDoor.Fetched.No("removed") to "removed",
            SendDoor.Fetched.No("lost") to "lost:接続タイムアウト",
        )
        for ((got, why) in bad) {
            ports.page.clear()
            m.begin("send", idOf(0))
            ports.answerFetch(got, if (why.startsWith("lost")) "接続タイムアウト" else "")
            assertEquals(why, why, ports.last("refused")!!.getString("why"))
            assertNull(why, ports.last("show"))
            // Still a trust screen (refused), with its guards, until the page closes it.
            assertTrue(why, m.up)
        }
        assertEquals(emptyList<String>(), ports.fallbacks)
    }

    @Test
    fun `a notification's screen - to a listening page, or SendActivity after the page's wait`() {
        // No page yet: it waits; then SendActivity.
        m.openFromNotice(idOf(0))
        ports.advance(TrustMachine.PAGE_WAIT_MS - 1)
        assertEquals(emptyList<String>(), ports.fallbacks)
        ports.advance(1)
        assertEquals(listOf(idOf(0)), ports.fallbacks)
        // The page took it in time: no SendActivity.
        m.openFromNotice(idOf(1))
        assertEquals("send/${idOf(1)}", m.takePending())
        assertNull(m.takePending())
        ports.advance(TrustMachine.PAGE_WAIT_MS)
        assertEquals(listOf(idOf(0)), ports.fallbacks)
        // A page that listens is told at once.
        m.listen(m.newPage(), true)
        m.openFromNotice(idOf(1))
        assertEquals(listOf("send/${idOf(1)}"), ports.onPage)
        // Gone again: waiting.
        m.pageGone()
        m.openFromNotice(idOf(0))
        assertEquals(1, ports.onPage.size)
        // Not an id: nothing.
        m.openFromNotice("../x")
        ports.advance(TrustMachine.PAGE_WAIT_MS)
        assertEquals(listOf(idOf(0), idOf(0)), ports.fallbacks)
    }

    @Test
    fun `an older page's late going does not stop the new page listening, nor end its screen`() {
        val old = m.newPage()
        m.listen(old, true)
        // The page starts again: the new one listens before the old one's module is destroyed.
        val new = m.newPage()
        m.listen(new, true)
        m.listen(old, false)
        m.openFromNotice(idOf(0))
        assertEquals(listOf("send/${idOf(0)}"), ports.onPage)
        val t = openShown()
        m.pageGone(old)
        assertTrue(m.up)
        assertEquals(emptyList<String>(), act(t))
        // An older page cannot listen over a newer one either.
        m.listen(old, true)
        m.pageGone(new)
        m.openFromNotice(idOf(1))
        assertEquals(1, ports.onPage.size)
        assertFalse(m.up)
        assertEquals(listOf("stale"), act(t))
        // A page that starts again or fails (no generation) ends whichever is there.
        val third = m.newPage()
        m.listen(third, true)
        openShown()
        m.pageGone()
        assertFalse(m.up)
        m.openFromNotice(idOf(1))
        assertEquals(1, ports.onPage.size)
        ports.advance(TrustMachine.PAGE_WAIT_MS)
        // The second tap took the first one's place: SendActivity once.
        assertEquals(listOf(idOf(1)), ports.fallbacks)
    }

    @Test
    fun `not a kind or an id - nothing is begun`() {
        assertFalse(TrustMachine.valid("pay", idOf(0)))
        assertFalse(TrustMachine.valid("send", "../x"))
        m.begin("pay", idOf(0))
        assertFalse(m.up)
        assertTrue(ports.fetches.isEmpty())
        ports.alive = false
        m.begin("send", idOf(0))
        assertFalse(m.up)
    }

    // --- The gate -------------------------------------------------------------------------

    @Test
    fun `the gate opens WAIT_MS after the values are drawn with the app in front`() {
        m.begin("send", idOf(0))
        ports.answerFetch(trusted(0))
        val t = ports.ticket()
        m.resumed(true)
        m.focused(true)
        ports.advance(SendRules.WAIT_MS * 3)
        // Not drawn: never open.
        assertFalse(ports.armed())
        assertEquals(listOf("refused:wait"), act(t))
        m.drawn(t)
        ports.advance(SendRules.WAIT_MS - 1)
        assertFalse(ports.armed())
        assertEquals(listOf("refused:wait"), act(t))
        ports.advance(1)
        assertTrue(ports.armed())
        assertEquals(emptyList<String>(), act(t))
        assertEquals(1, ports.acts.size)
    }

    @Test
    fun `the gate closes and waits again on each return of the screen and of the focus`() {
        val t = openShown()
        assertTrue(ports.armed())
        for (way in listOf<(Boolean) -> Unit>(m::resumed, m::focused)) {
            way(false)
            assertFalse(ports.armed())
            assertEquals(listOf("refused:wait"), act(t))
            way(true)
            assertEquals(listOf("refused:wait"), act(t))
            ports.advance(SendRules.WAIT_MS - 1)
            assertEquals(listOf("refused:wait"), act(t))
            ports.advance(1)
            assertTrue(ports.armed())
        }
        assertEquals(emptyList<String>(), act(t))
        assertEquals(1, ports.acts.size)
    }

    @Test
    fun `cancel does not wait for the gate, but needs the ticket`() {
        m.begin("send", idOf(0))
        ports.answerFetch(trusted(0))
        val t = ports.ticket()
        assertEquals(listOf("refused:action"), act(t, "send.other"))
        assertEquals(listOf("stale"), act("not-a-ticket", "send.cancel"))
        val done = act(t, "send.cancel")
        assertNull(ports.acts.first().hash)
        assertEquals(listOf("refused:busy"), act(t, "send.cancel"))
        ports.answerAct("cancelled")
        assertEquals(listOf("cancelled"), done)
        assertEquals(listOf("refused:not_waiting"), act(t, "send.cancel"))
    }

    // --- The mini-app box -----------------------------------------------------------------

    @Test
    fun `the box is shut and blocked while the screen is up, and an act refused if one is there`() {
        ports.appsOpen = true
        val t = openShown()
        assertEquals(1, ports.appsShut)
        assertTrue(ports.blocked)
        ports.appsOpen = true
        assertEquals(listOf("refused:app_open"), act(t))
        assertEquals(listOf("refused:app_open"), act(t, "send.cancel"))
        assertTrue(ports.acts.isEmpty())
        ports.appsOpen = false
        m.close("send", idOf(0))
        assertFalse(ports.blocked)
    }

    // --- Tickets --------------------------------------------------------------------------

    @Test
    fun `a ticket is stale after the screen is opened again, closed, its page gone, or destroyed`() {
        for (end in listOf<() -> Unit>(
            { m.begin("send", idOf(0)) },
            { m.close("send", idOf(0)) },
            { m.pageGone() },
            { m.destroy() },
        )) {
            val t = openShown()
            end()
            assertEquals(listOf("stale"), act(t))
            assertEquals(listOf("stale"), act(t, "send.cancel"))
            m.drawn(t)
            assertTrue(ports.acts.isEmpty())
        }
    }

    @Test
    fun `another screen's close does not end this one`() {
        val t = openShown(0)
        m.close("send", idOf(1))
        assertTrue(m.up)
        assertEquals(emptyList<String>(), act(t))
    }

    @Test
    fun `the requestId is the send's, whatever the ticket`() {
        val t = openShown(0)
        act(t)
        val first = ports.acts.last().requestId
        ports.answerAct("lost")
        m.begin("send", idOf(0))
        ports.answerFetch(trusted(0))
        val again = ports.ticket()
        assertNotEquals(t, again)
        m.drawn(again)
        ports.advance(SendRules.WAIT_MS)
        act(again)
        assertEquals(first, ports.acts.last().requestId)
        assertEquals(SendRequests.of(idOf(0)), first)
    }

    @Test
    fun `A's late answers are dropped while B is open`() {
        val a = openShown(0)
        val done = act(a)
        // B is opened before A's send answers; A's record comes late too.
        m.begin("send", idOf(1))
        m.begin("send", idOf(0))
        m.begin("send", idOf(1))
        ports.answerFetch(trusted(1))
        ports.answerFetch(trusted(0))
        ports.answerFetch(trusted(1))
        val b = ports.ticket()
        assertEquals(idOf(1), ports.last("show")!!.getString("id"))
        m.drawn(b)
        ports.advance(SendRules.WAIT_MS)
        val before = ports.page.size
        ports.answerAct("sent")
        assertEquals(listOf("stale"), done)
        // Nothing of A's reached B's page, and B is as it was.
        assertEquals(before, ports.page.size)
        assertTrue(ports.armed())
        assertEquals(emptyList<String>(), act(b))
        assertEquals(idOf(1), ports.acts.last().id)
    }

    // --- Answers --------------------------------------------------------------------------

    @Test
    fun `a lost send is offered again, and re-armed, the answers after it read the record again`() {
        val t = openShown()
        val done = act(t)
        assertFalse(ports.armed())
        ports.answerAct("lost", "接続タイムアウト")
        assertEquals(listOf("lost:接続タイムアウト"), done)
        ports.advance(SendRules.WAIT_MS)
        assertTrue(ports.armed())
        // Sent again: the PC says it is not waiting (the first went). The record is read.
        val again = act(t)
        ports.answerAct("not_waiting")
        assertEquals(listOf("refused:not_waiting"), again)
        assertEquals(1, ports.fetches.size)
        ports.answerFetch(trusted(0, state = "sent"))
        assertEquals("sent", ports.last("show")!!.getString("state"))
        assertFalse(ports.last("show")!!.getBoolean("waiting"))
        assertEquals(listOf("refused:not_waiting"), act(t))
    }

    @Test
    fun `a 503 after a lost send is as lost - the same request again, and the record read`() {
        val t = openShown()
        act(t)
        ports.answerAct("lost")
        ports.advance(SendRules.WAIT_MS)
        val again = act(t)
        ports.answerAct("starting")
        assertEquals(listOf("lost:HTTP 503 starting"), again)
        assertEquals(1, ports.fetches.size)
        ports.answerFetch(SendDoor.Fetched.No("starting"))
        ports.advance(SendRules.WAIT_MS)
        assertTrue(ports.armed())
        assertEquals(emptyList<String>(), act(t))
    }

    @Test
    fun `a 503 on a first send - it did not go, the screen is over`() {
        val t = openShown()
        val done = act(t)
        ports.answerAct("starting")
        assertEquals(listOf("refused:starting"), done)
        assertTrue(ports.fetches.isEmpty())
        assertEquals(listOf("refused:not_waiting"), act(t))
    }

    @Test
    fun `a lost cancel - the cancel again, its 409 is not followed by a read`() {
        val t = openShown()
        val done = act(t, "send.cancel")
        ports.answerAct("lost")
        assertEquals(listOf("lost"), done)
        val again = act(t, "send.cancel")
        ports.answerAct("not_waiting")
        assertEquals(listOf("refused:not_waiting"), again)
        assertTrue(ports.fetches.isEmpty())
    }

    @Test
    fun `final answers end the actions`() {
        for (outcome in listOf("sent", "failed", "unknown")) {
            val t = openShown()
            val done = act(t)
            ports.answerAct(outcome)
            assertEquals(listOf(outcome), done)
            assertEquals(listOf("refused:not_waiting"), act(t))
        }
    }

    @Test
    fun `a record with another hash under the same id - stale, the screen over, the guards kept`() {
        val t = openShown()
        act(t)
        ports.answerAct("lost")
        ports.advance(SendRules.WAIT_MS)
        act(t).also { ports.answerAct("was_unknown") }
        val other = trusted(1)
        ports.answerFetch(other.copy(id = idOf(0)))
        assertEquals("stale", ports.last("said")!!.getString("what"))
        assertEquals(listOf("stale"), act(t))
        assertTrue(m.up)
    }

    @Test
    fun `a touch through another window is told to the page`() {
        val t = openShown()
        m.obscured()
        assertEquals("obscured", ports.last("said")!!.getString("what"))
        assertEquals(t, ports.last("said")!!.getString("ticket"))
    }

    // --- The window's guards --------------------------------------------------------------

    @Test
    fun `FLAG_SECURE and the hidden overlays - set before any value, then only what was set taken off`() {
        m.begin("send", idOf(0))
        assertTrue(ports.secureOn)
        assertTrue(ports.hidden)
        assertTrue(ports.page.isEmpty())
        // Opened again while up: what was there before the first stays the reference.
        m.begin("send", idOf(1))
        m.close("send", idOf(1))
        assertFalse(ports.secureOn)
        assertFalse(ports.hidden)
        assertEquals(listOf(true, false), ports.hideCalls)
        // FLAG_SECURE that was there before stays.
        ports.secureOn = true
        m.begin("send", idOf(0))
        m.pageGone()
        assertTrue(ports.secureOn)
        // Before Android 12: never touched.
        ports.secureOn = false
        ports.canHide = false
        ports.hideCalls.clear()
        m.begin("send", idOf(0))
        m.destroy()
        assertEquals(emptyList<Boolean>(), ports.hideCalls)
        assertFalse(ports.secureOn)
        assertFalse(ports.blocked)
        // Ended twice: nothing more.
        m.destroy()
        assertFalse(ports.secureOn)
    }

    @Test
    fun `the time left is counted on the PC's clock and the record read at 0`() {
        openShown()
        val left = trusted(0).leftMs
        ports.advance(left - SendRules.WAIT_MS - TrustMachine.TICK_MS)
        assertTrue(ports.fetches.isEmpty())
        ports.advance(TrustMachine.TICK_MS * 2)
        assertEquals(1, ports.fetches.size)
    }

    // --- A call the PC holds (approve, S1-PHONE-AGENT §4.4) ---------------------------------

    private val approveCase = FIXTURE.getJSONObject("approve").getJSONArray("cases").getJSONObject(0).getJSONObject("detail")
    private val aid = approveCase.getString("id")
    private val turn = "4f6c1d2e-8a9b-4c3d-9e0f-112233445566"
    private fun approveTrusted() = SendDoor.readTrusted("approve", aid, 200, approveCase.toString()) as SendDoor.Trusted

    private fun openApprove(): String {
        m.begin("approve", aid)
        ports.answerFetch(approveTrusted())
        val ticket = ports.ticket()
        m.drawn(ticket)
        m.resumed(true)
        m.focused(true)
        ports.advance(SendRules.WAIT_MS)
        return ticket
    }

    @Test
    fun `approve - its slots, 実行 after the wait, the answer with the card's hash, the turn it started`() {
        val ticket = openApprove()
        val show = ports.last("show")!!
        assertEquals("approve", show.getString("kind"))
        val slots = show.getJSONArray("slots")
        assertEquals(listOf("approve.title", "approve.lines", "approve.expiresAt", "approve.state"), (0 until slots.length()).map { slots.getJSONObject(it).getString("slot") })
        assertTrue(ports.armed())
        val out = results()
        m.act(ticket, "send.confirm") { out += it }
        assertEquals("refused:action", out.last())
        m.act(ticket, "approve.yes") { out += it }
        val asked = ports.acts.first()
        assertEquals(aid, asked.id)
        assertEquals(approveCase.getString("hash"), asked.hash)
        assertEquals("yes", asked.answer)
        // She is answering: held still, the same answer can go again.
        ports.answerAct("answering")
        assertEquals("refused:answering", out.last())
        ports.advance(SendRules.WAIT_MS)
        m.act(ticket, "approve.yes") { out += it }
        ports.answerAct("lost", "接続タイムアウト（SocketTimeoutException）")
        assertEquals("lost:接続タイムアウト（SocketTimeoutException）", out.last())
        ports.advance(SendRules.WAIT_MS)
        m.act(ticket, "approve.yes") { out += it }
        ports.answerAct("approved:$turn")
        assertEquals("approved:$turn", out.last())
        m.act(ticket, "approve.yes") { out += it }
        assertEquals("refused:not_waiting", out.last())
    }

    @Test
    fun `approve - cancel answers no, expired is over, gone before it is shown is said, never the host's own screen`() {
        var ticket = openApprove()
        val out = results()
        m.act(ticket, "approve.cancel") { out += it }
        assertEquals("no", ports.acts.first().answer)
        ports.answerAct("expired")
        assertEquals("refused:expired", out.last())
        m.close("approve", aid)
        // Its two minutes: the record asked again says it is gone.
        ticket = openApprove()
        ports.advance(2 * 60_000L)
        ports.answerFetch(SendDoor.Fetched.No("expired"))
        assertEquals("expired", ports.last("said")!!.getString("what"))
        m.act(ticket, "approve.yes") { out += it }
        assertEquals("refused:not_waiting", out.last())
        m.close("approve", aid)
        m.begin("approve", aid)
        ports.answerFetch(SendDoor.Fetched.No("expired"))
        assertEquals("expired", ports.last("refused")!!.getString("why"))
        m.begin("approve", aid)
        ports.answerFetch(SendDoor.Fetched.No("none"))
        assertEquals("none", ports.last("refused")!!.getString("why"))
        assertTrue(ports.fallbacks.isEmpty())
    }

    @Test
    fun `approve - a card that is not the PC's shape is not shown`() {
        for (canonical in listOf(
            "{\"kind\":\"send\",\"tool\":\"room_start\",\"title\":\"x\",\"lines\":[]}",
            "{\"kind\":\"approve\",\"tool\":\"room_start\",\"title\":\"x\",\"lines\":[],\"more\":1}",
            "{\"kind\":\"approve\",\"tool\":\"room_start\",\"title\":\"x\u202e\",\"lines\":[]}",
            "{\"kind\":\"approve\",\"tool\":\"room_start\",\"title\":\"x\",\"lines\":[1]}",
        )) {
            m.begin("approve", aid)
            val d = JSONObject(approveCase.toString()).put("canonical", canonical).put("hash", sha256(canonical))
            ports.answerFetch(SendDoor.readTrusted("approve", aid, 200, d.toString()))
            assertEquals(canonical, "unreadable", ports.last("refused")!!.getString("why"))
        }
    }
}
