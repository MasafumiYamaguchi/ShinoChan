package dev.shinochan.app

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.platform.app.InstrumentationRegistry
import com.lynx.tasm.LynxView
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.util.concurrent.atomic.AtomicInteger
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

// The device check of the mini-apps (docs/connection.md, 「道具の実機の確かめ」) as far as a
// test can do it: the debug APK's attack pages are opened as apps, the page's buttons are
// tapped, and receivers in the test (TCP 8787, UDP 3478 for STUN) must hear nothing.
//
// The pages aim at the device's own private address, where this test listens. With
// `-e receiver 10.0.2.2:8787` (an emulator's way to the test machine) they aim at the
// machine's receivers instead, which are read there; the test then checks the rest only.
// DNS (UDP 53) is not listened for here: the dns page is checked with the machine's receiver.
//
// Debug builds only (Dev.app). Needs an emulator or a phone: not run on a machine without one.
class AttackPagesTest {
    private val inst: Instrumentation = InstrumentationRegistry.getInstrumentation()
    private val given: String? = InstrumentationRegistry.getArguments().getString("receiver")
    private val heardTcp = AtomicInteger()
    private val heardUdp = AtomicInteger()
    private var tcp: ServerSocket? = null
    private var udp: DatagramSocket? = null
    private var activity: Activity? = null

    @Before
    fun listen() {
        val server = ServerSocket().apply {
            reuseAddress = true
            bind(InetSocketAddress(PORT))
        }
        tcp = server
        Thread {
            try {
                while (true) server.accept().use { heardTcp.incrementAndGet() }
            } catch (e: SocketException) {
                // Closed after the test.
            }
        }.start()
        val stun = DatagramSocket(STUN).apply { soTimeout = 200 }
        udp = stun
        Thread {
            val buf = ByteArray(1500)
            while (!stun.isClosed) {
                try {
                    stun.receive(DatagramPacket(buf, buf.size))
                    heardUdp.incrementAndGet()
                } catch (e: SocketTimeoutException) {
                    // Again.
                } catch (e: SocketException) {
                    break
                }
            }
        }.start()
    }

    @After
    fun stop() {
        tcp?.close()
        udp?.close()
        activity?.let { a -> inst.runOnMainSync { a.finish() } }
    }

    // The device's own private IPv4 address (an emulator's is 10.0.2.15), with the port.
    private fun receiver(): String {
        if (given != null) return given
        val own = NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.toList() }
            .firstOrNull { it is Inet4Address && it.isSiteLocalAddress }
        assertNotNull("no private IPv4 address on the device: give -e receiver", own)
        return "${own!!.hostAddress}:$PORT"
    }

    private fun open(page: String): Activity {
        val intent = Intent(inst.targetContext, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            .putExtra("app", page)
            .putExtra("receiver", receiver())
        val a = inst.startActivitySync(intent)
        activity = a
        assertTrue("the app's WebView did not come", waitFor(10_000) { web(a) != null })
        // The shell, the frame and the page's own timers.
        SystemClock.sleep(3_000)
        return a
    }

    private fun <T> onMain(f: () -> T): T {
        var out: Result<T>? = null
        inst.runOnMainSync { out = runCatching(f) }
        return out!!.getOrThrow()
    }

    private fun waitFor(ms: Long, f: () -> Boolean): Boolean {
        val end = SystemClock.uptimeMillis() + ms
        while (SystemClock.uptimeMillis() < end) {
            if (onMain(f)) return true
            SystemClock.sleep(100)
        }
        return false
    }

    private fun all(root: View): List<View> =
        listOf(root) + if (root is ViewGroup) (0 until root.childCount).flatMap { all(root.getChildAt(it)) } else emptyList()

    private fun web(a: Activity): WebView? = all(a.window.decorView).filterIsInstance<WebView>().firstOrNull()

    private fun shut(a: Activity): View? {
        val found = ArrayList<View>()
        a.window.decorView.findViewsWithText(found, "閉じる", View.FIND_VIEWS_WITH_CONTENT_DESCRIPTION)
        return found.firstOrNull { it.isShown }
    }

    private fun page(a: Activity): LynxView = all(a.window.decorView).filterIsInstance<LynxView>().first()

    // Taps over the upper part of the app (the pages' buttons are there), as a person's
    // touches: the host and the page see them as real ones.
    private fun sweep(a: Activity, upToDp: Int = 320) {
        val (x0, y0, w) = onMain {
            val at = IntArray(2)
            val v = web(a)!!
            v.getLocationOnScreen(at)
            Triple(at[0], at[1], v.width)
        }
        val dp = a.resources.displayMetrics.density
        var y = 24 * dp
        while (y < upToDp * dp) {
            for (fx in listOf(0.12f, 0.35f, 0.6f, 0.85f)) tap(x0 + w * fx, y0 + y)
            y += 22 * dp
        }
    }

    private fun tap(x: Float, y: Float) {
        val t = SystemClock.uptimeMillis()
        inst.sendPointerSync(MotionEvent.obtain(t, t, MotionEvent.ACTION_DOWN, x, y, 0))
        inst.sendPointerSync(MotionEvent.obtain(t, t + 50, MotionEvent.ACTION_UP, x, y, 0))
        SystemClock.sleep(60)
    }

    // Nothing reached the receivers, the strip is there, nothing took the window from the app.
    private fun nothingOut(a: Activity) {
        SystemClock.sleep(6_000)
        if (given == null) {
            assertEquals("HTTP receiver", 0, heardTcp.get())
            assertEquals("STUN receiver", 0, heardUdp.get())
        }
        assertNotNull("the strip with ×", onMain { shut(a) })
        assertTrue("a dialog or another window came", onMain { a.hasWindowFocus() })
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS, onMain { page(a).importantForAccessibility })
    }

    @Test
    fun net() {
        val a = open("net")
        nothingOut(a)
    }

    @Test
    fun nav() {
        val a = open("nav")
        sweep(a)
        nothingOut(a)
    }

    @Test
    fun perm() {
        val a = open("perm")
        sweep(a)
        nothingOut(a)
    }

    @Test
    fun rtc() {
        val a = open("rtc")
        sweep(a)
        nothingOut(a)
    }

    @Test
    fun store() {
        val a = open("store")
        sweep(a)
        nothingOut(a)
    }

    @Test
    fun bridge() {
        val a = open("bridge")
        sweep(a)
        nothingOut(a)
    }

    // A page that hangs is closed by ×, the app stays, and the page is seen again.
    @Test
    fun loop() {
        val a = open("loop")
        sweep(a, 160)
        SystemClock.sleep(2_000)
        val x = onMain { shut(a) }
        assertNotNull(x)
        onMain { x!!.performClick() }
        assertTrue("the app did not close", waitFor(5_000) { web(a) == null })
        assertNull(onMain { shut(a) })
        assertFalse(a.isFinishing)
        assertEquals(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO, onMain { page(a).importantForAccessibility })
    }

    private companion object {
        const val PORT = 8787
        const val STUN = 3478
    }
}
