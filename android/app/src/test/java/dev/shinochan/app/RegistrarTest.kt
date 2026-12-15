package dev.shinochan.app

import java.util.concurrent.Executor
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class RegistrarTest {
    private val server = MockWebServer()

    // Jobs wait here until run, in order: what is asked at once can be raced.
    private val jobs = ArrayDeque<Runnable>()
    private val worker = Executor { jobs.addLast(it) }
    private fun runJobs() {
        while (jobs.isNotEmpty()) jobs.removeFirst().run()
    }

    private inner class Phone : PushPhone {
        override val supported = true
        var allowed = true
        var token: String? = "fAkEtOkEn0000000000:APA91bFake_-.0"
        var drops = true
        val log = mutableListOf<String>()
        val flags = mutableMapOf<String, Boolean>()
        override fun allowed() = allowed
        override fun token() = token.also { log += "token" }
        override fun dropToken() = drops.also { log += "drop" }
        override fun autoInit(on: Boolean) { log += "autoInit $on" }
        override fun link() = Link(server.url("/").toString().trimEnd('/'), "t0k")
        override fun flag(name: String) = flags[name] == true
        override fun setFlag(name: String, on: Boolean) { flags[name] = on }
    }

    private val phone = Phone()
    private lateinit var registrar: Registrar
    private val answers = mutableListOf<String>()

    @Before
    fun start() {
        server.start()
        registrar = Registrar(phone, PushDoor(OkHttpClient()), worker)
    }

    @After
    fun stop() = server.shutdown()

    private fun answer(status: Int, body: String) =
        server.enqueue(MockResponse().setResponseCode(status).setBody(body))

    // The methods asked since the last time.
    private var taken = 0
    private fun asked(): List<String> {
        val now = server.requestCount
        return (taken until now).map { server.takeRequest().method.orEmpty() }.also { taken = now }
    }

    private fun enable(on: Boolean) = registrar.enable(on) { status, pc -> answers += "$status $pc" }

    @Test
    fun `on puts the token, off takes it away`() {
        answer(200, """{"push":"on"}""")
        enable(true)
        runJobs()
        assertEquals(listOf("on on"), answers)
        answer(200, "{}")
        enable(false)
        runJobs()
        assertEquals(listOf("on on", "off "), answers)
        assertEquals(listOf("PUT", "DELETE"), asked())
        assertEquals(listOf("autoInit true", "token", "autoInit false", "drop"), phone.log)
        assertFalse(phone.flag(Registrar.PENDING_PUT) || phone.flag(Registrar.PENDING_DELETE))
    }

    @Test
    fun `turned off before the registration ran, nothing is put`() {
        enable(true)
        enable(false)
        answer(200, "{}")
        runJobs()
        assertEquals(listOf("DELETE"), asked())
        assertEquals("off", registrar.status())
        // And a token that comes late is not put either.
        registrar.newToken("fAkEtOkEn0000000000:APA91bLate")
        runJobs()
        assertEquals(emptyList<String>(), asked())
    }

    @Test
    fun `a registration that did not get through is tried again`() {
        answer(502, "<html>")
        enable(true)
        runJobs()
        assertEquals(listOf("on lost"), answers)
        assertTrue(phone.flag(Registrar.PENDING_PUT))
        answer(200, """{"push":"off","reason":"no_key"}""")
        registrar.retry()
        runJobs()
        assertFalse(phone.flag(Registrar.PENDING_PUT))
        assertEquals(listOf("PUT", "PUT"), asked())
        // Nothing left: nothing is sent.
        registrar.retry()
        runJobs()
        assertEquals(emptyList<String>(), asked())
    }

    @Test
    fun `a turning off that did not get through is tried again`() {
        phone.flags[Registrar.ENABLED] = true
        answer(502, "")
        enable(false)
        runJobs()
        assertTrue(phone.flag(Registrar.PENDING_DELETE))
        // The PC took it, but the token was not forgotten: still to do.
        answer(200, "{}")
        phone.drops = false
        registrar.retry()
        runJobs()
        assertTrue(phone.flag(Registrar.PENDING_DELETE))
        answer(404, """{"error":"no_route"}""")
        phone.drops = true
        registrar.retry()
        runJobs()
        assertFalse(phone.flag(Registrar.PENDING_DELETE))
        assertEquals(listOf("DELETE", "DELETE", "DELETE"), asked())
    }

    @Test
    fun `on but not allowed by the phone, the PC is told to send none`() {
        phone.allowed = false
        answer(200, "{}")
        enable(true)
        runJobs()
        assertEquals(listOf("denied "), answers)
        assertEquals(listOf("DELETE"), asked())
        assertFalse("no token asked for", "token" in phone.log)
        // Allowed later: the next registration puts it, and nothing is left to take away.
        phone.allowed = true
        answer(200, """{"push":"on"}""")
        registrar.register()
        runJobs()
        assertEquals(listOf("PUT"), asked())
        assertEquals("on", registrar.status())
        assertFalse(phone.flag(Registrar.PENDING_DELETE))
    }
}

class NoticeFetcherOffTest {
    private val server = MockWebServer()

    @After
    fun stop() = server.shutdown()

    private class Shown : NoticeOutput {
        val log = mutableListOf<String>()
        override fun inFront() = false
        override fun canShow() = true
        override fun passToApp(id: String) { log += "app" }
        override fun show(notice: Notice) { log += "show" }
        override fun showContentless(signal: Signal) { log += "contentless" }
    }

    @Test
    fun `turned off, a late signal shows nothing and asks nothing`() {
        server.start()
        val out = Shown()
        val base = server.url("/").toString().trimEnd('/')
        val off = NoticeFetcher(OkHttpClient(), { Link(base, "t0k") }, out, { false })
        assertEquals(Taken.Left, off.handle(Signal("talk", "0b0c0d0e-0000-4000-8000-000000000022")))
        assertEquals(0, server.requestCount)
        assertEquals(emptyList<String>(), out.log)
    }

    @Test
    fun `a notice that is not the one asked for is not shown`() {
        server.start()
        val out = Shown()
        val base = server.url("/").toString().trimEnd('/')
        val fetcher = NoticeFetcher(OkHttpClient(), { Link(base, "t0k") }, out)
        server.enqueue(
            MockResponse().setBody(
                """{"id":"0b0c0d0e-0000-4000-8000-000000000099","kind":"talk","at":"2026-12-15T03:00:00.000Z","text":"x","seen":false}""",
            ),
        )
        assertTrue(fetcher.handle(Signal("talk", "0b0c0d0e-0000-4000-8000-000000000022")) is Taken.Got)
        assertEquals(emptyList<String>(), out.log)
    }
}
