package dev.shinochan.app

import com.lynx.tasm.behavior.LynxProp
import com.lynx.tasm.behavior.utils.PropsUpdater
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.EOFException
import java.io.FilterInputStream
import java.io.InputStream
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private fun msg(type: Int, payload: ByteArray = ByteArray(0), length: Long = payload.size.toLong()): ByteArray =
    ByteArrayOutputStream().also {
        DataOutputStream(it).apply {
            writeByte(type)
            writeInt(length.toInt())
            write(payload)
        }
    }.toByteArray()

private fun u16(vararg v: Int): ByteArray =
    ByteArrayOutputStream().also { out -> DataOutputStream(out).apply { v.forEach { writeShort(it) } } }.toByteArray()

// The start of a PNG file of that size: all the parser looks at.
private fun png(w: Int, h: Int): ByteArray =
    ByteArrayOutputStream().also {
        DataOutputStream(it).apply {
            write(byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10))
            writeInt(13)
            writeBytes("IHDR")
            writeInt(w)
            writeInt(h)
            write(byteArrayOf(8, 2, 0, 0, 0))
        }
    }.toByteArray()

private fun size(w: Int, h: Int) = msg(1, u16(w, h))

private fun rect(x: Int, y: Int, w: Int, h: Int) = msg(2, u16(x, y) + png(w, h))

private fun frames(vararg bytes: ByteArray) = RoomFrames(ByteArrayInputStream(bytes.fold(ByteArray(0), ByteArray::plus)))

// One byte at a time, as a slow line may.
private class Trickle(input: InputStream) : FilterInputStream(input) {
    override fun read(b: ByteArray, off: Int, len: Int) = super.read(b, off, minOf(len, 1))
}

class RoomFramesTest {
    @Test fun `the messages come one by one, however the bytes arrive`() {
        val all = size(1280, 720) + rect(64, 128, 192, 64) + msg(3) + msg(4) + msg(5, "lost".toByteArray())
        for (input in listOf(ByteArrayInputStream(all), Trickle(ByteArrayInputStream(all)))) {
            val f = RoomFrames(input)
            assertEquals(RoomMsg.Size(1280, 720), f.next())
            val r = f.next() as RoomMsg.Rect
            assertEquals(listOf(64, 128, 192, 64), listOf(r.x, r.y, r.width, r.height))
            assertArrayEquals(png(192, 64), r.png)
            assertEquals(RoomMsg.Frame, f.next())
            assertEquals(RoomMsg.Ping, f.next())
            assertEquals(RoomMsg.End("lost"), f.next())
            assertNull(f.next())
        }
    }

    @Test fun `an unknown type is passed over by its length`() {
        val f = frames(msg(99, ByteArray(20_000) { 1 }), msg(0), msg(3))
        assertEquals(RoomMsg.Frame, f.next())
        assertNull(f.next())
    }

    @Test fun `a length over 16 MiB ends it, before anything is read for it`() {
        assertThrows(BadFrame::class.java) { frames(msg(99, length = RoomFrames.MAX_LENGTH + 1)).next() }
        assertThrows(BadFrame::class.java) { frames(msg(2, length = 0xffffffffL)).next() }
    }

    @Test fun `a screen is 1 to 4096 on a side`() {
        assertEquals(RoomMsg.Size(4096, 4096), frames(size(4096, 4096)).next())
        for (bad in listOf(size(0, 10), size(10, 0), size(4097, 10), size(10, 4097), msg(1, u16(1, 1, 1)))) {
            assertThrows(BadFrame::class.java) { frames(bad).next() }
        }
    }

    @Test fun `a rect lies inside the screen`() {
        fun second(r: ByteArray) = frames(size(100, 50), r).apply { next() }.next()
        assertTrue(second(rect(36, 0, 64, 50)) is RoomMsg.Rect)
        for (bad in listOf(rect(37, 0, 64, 50), rect(0, 1, 64, 50), rect(101, 0, 1, 1), rect(0, 0, 0, 1), rect(0, 0, -1, 1))) {
            assertThrows(BadFrame::class.java) { second(bad) }
        }
        assertThrows(BadFrame::class.java) { second(msg(2, u16(0, 0) + ByteArray(40))) }
        // Before any size there is no screen to be in.
        assertThrows(BadFrame::class.java) { frames(rect(0, 0, 1, 1)).next() }
    }

    @Test fun `a stream that stops inside a message is not a clean end`() {
        val all = size(10, 10)
        for (n in 1 until all.size) {
            assertThrows(EOFException::class.java) { frames(all.copyOf(n)).next() }
        }
        assertThrows(EOFException::class.java) { frames(msg(99, ByteArray(3), length = 4)).next() }
    }
}

class RoomZoomTest {
    private fun zoom(vw: Int = 1000, vh: Int = 2000, iw: Int = 500, ih: Int = 500) =
        RoomZoom().apply {
            view(vw, vh)
            image(iw, ih)
        }

    private fun at(z: RoomZoom) = listOf(z.scale, z.left, z.top)

    @Test fun `it fits whole, in the middle`() {
        assertEquals(listOf(2f, 0f, 500f), at(zoom()))
        assertEquals(listOf(2f, 500f, 0f), at(zoom(vw = 2000, vh = 1000)))
    }

    @Test fun `a pinch holds the point under it, within 1 and 6`() {
        val z = zoom()
        z.zoomBy(2f, 250f, 1000f)
        // The picture's point (125, 250) was under the focus and still is.
        assertEquals(250f, z.left + 125 * z.scale, 0.01f)
        assertEquals(1000f, z.top + 250 * z.scale, 0.01f)
        z.zoomBy(100f, 500f, 1000f)
        assertEquals(6f, z.zoom)
        z.zoomBy(0.001f, 0f, 0f)
        assertEquals(listOf(2f, 0f, 500f), at(z))
    }

    @Test fun `a drag stops at the edges, and does nothing to what fits`() {
        val z = zoom()
        z.pan(300f, 300f)
        assertEquals(listOf(2f, 0f, 500f), at(z))
        z.zoomBy(4f, 500f, 1000f)
        z.pan(1e6f, 1e6f)
        assertEquals(listOf(8f, 0f, 0f), at(z))
        z.pan(-1e6f, -1e6f)
        assertEquals(listOf(8f, -3000f, -2000f), at(z))
    }

    @Test fun `a double tap goes to 2_5 times at the point and back`() {
        val z = zoom()
        z.doubleTap(600f, 1000f)
        assertEquals(2.5f, z.zoom)
        assertEquals(600f, z.left + 300 * z.scale, 0.01f)
        z.doubleTap(10f, 10f)
        assertEquals(listOf(2f, 0f, 500f), at(z))
    }

    @Test fun `a new size of the view keeps the zoom, a new size of the picture starts whole`() {
        val z = zoom()
        z.zoomBy(3f, 500f, 1000f)
        z.view(2000, 1000)
        assertEquals(3f, z.zoom)
        // The middle of the picture is still in the middle.
        assertEquals(1000f, z.left + 250 * z.scale, 0.01f)
        assertEquals(500f, z.top + 250 * z.scale, 0.01f)
        z.image(500, 500)
        assertEquals(3f, z.zoom)
        z.image(800, 600)
        assertEquals(1f, z.zoom)
    }

    // A wide picture in a tall view, as on a phone held upright: shown at half the height.
    private fun upright() = zoom(vw = 1000, vh = 2000, iw = 500, ih = 250).apply { alignTop = true }

    @Test fun `aligned to the top, a picture shorter than the view lies there`() {
        val z = upright()
        assertEquals(listOf(2f, 0f, 0f), at(z))
        z.pan(0f, 300f)
        assertEquals(0f, z.top)
        z.alignTop = false
        assertEquals(listOf(2f, 0f, 750f), at(z))
    }

    @Test fun `zoomed in it fills as ever, and zoomed out it is back at the top`() {
        val z = upright()
        // Shorter still: it stays at the top, held across only.
        z.zoomBy(2f, 250f, 100f)
        assertEquals(listOf(4f, -250f, 0f), at(z))
        // Taller than the view: the point under the finger holds, and no gap at an edge.
        z.zoomBy(3f, 500f, 300f)
        assertEquals(12f, z.scale)
        assertEquals(500f, z.left + 187.5f * z.scale, 0.01f)
        assertEquals(-600f, z.top, 0.01f)
        z.pan(0f, 1e6f)
        assertEquals(0f, z.top, 0.01f)
        z.pan(0f, -1e6f)
        assertEquals(-1000f, z.top, 0.01f)
        z.zoomBy(0.001f, 500f, 1900f)
        assertEquals(listOf(2f, 0f, 0f), at(z))
    }

    @Test fun `a double tap goes in from the top and back`() {
        val z = upright()
        z.doubleTap(600f, 200f)
        assertEquals(2.5f, z.zoom)
        assertEquals(0f, z.top)
        assertEquals(600f, z.left + 300 * z.scale, 0.01f)
        z.doubleTap(10f, 10f)
        assertEquals(listOf(2f, 0f, 0f), at(z))
    }

    // The keyboard comes up: what was at the top must not jump to the bottom of the picture.
    @Test fun `a view that grows too small for it shows its middle`() {
        val z = upright()
        z.zoomBy(2f, 500f, 100f)
        z.view(1000, 400)
        assertEquals(400f / 2, z.top + 125 * z.scale, 0.01f)
    }

    @Test fun `a picture as tall as the view or taller is as in the middle`() {
        val z = zoom(vw = 2000, vh = 1000).apply { alignTop = true }
        assertEquals(listOf(2f, 500f, 0f), at(z))
    }

    @Test fun `nothing before there is a view and a picture`() {
        val z = RoomZoom()
        z.zoomBy(2f, 1f, 1f)
        z.pan(5f, 5f)
        assertEquals(0f, z.scale)
        assertEquals(1f, z.zoom)
    }
}

class RoomDoorTest {
    @Test fun `each refusal has its words`() {
        fun words(code: Int, error: String?) = RoomFault.of(code, error?.let { """{"error":"$it"}""" } ?: "<html>").words
        assertEquals("部屋につながりません（room_unreachable）", words(502, "room_unreachable"))
        assertEquals("部屋のパスワードが違います（room_auth）", words(502, "room_auth"))
        assertEquals("ほかの画面で開いています（429）", words(429, "room_busy"))
        assertEquals("この PC では部屋を見られません（404）", words(404, "no_route"))
        assertEquals("しのは起動中です（503）", words(503, "starting"))
        assertEquals("この端末の接続は解除されています（401）", words(401, "unauthorized"))
        // A tunnel's own answers are the network.
        assertEquals("接続が切れました", words(502, null))
        assertEquals("接続が切れました", words(404, null))
        assertEquals("接続が切れました", words(500, "x"))
        assertEquals(RoomFault.REMOVED, RoomFault.ended("removed"))
        assertEquals(RoomFault.LOST, RoomFault.ended("closing"))
        assertEquals(RoomFault.LOST, RoomFault.ended("lost"))
    }

    private fun server(response: MockResponse, run: (RoomDoor, MockWebServer) -> Unit) {
        val server = MockWebServer()
        server.enqueue(response)
        server.start()
        try {
            run(RoomDoor(OkHttpClient()) { Link(server.url("/").toString().trimEnd('/'), "tok") }, server)
        } finally {
            server.shutdown()
        }
    }

    @Test fun `the stream is asked for with the token and without can, and read to its end`() {
        val body = size(8, 8) + rect(0, 0, 8, 8) + msg(3) + msg(5, "closing".toByteArray())
        server(MockResponse().setBody(Buffer().write(body))) { door, server ->
            val got = mutableListOf<RoomMsg>()
            assertEquals(RoomDoor.Ended(RoomFault.LOST, true), door.watch().run { got.add(it) })
            assertEquals(3, got.size)
            val asked = server.takeRequest()
            assertEquals("GET /v1/room/screen HTTP/1.1", asked.requestLine)
            assertEquals("Bearer tok", asked.getHeader("Authorization"))
            assertNull(asked.getHeader("X-Shino-Can"))
        }
    }

    @Test fun `a refusal never was up, and a given up watch asks nothing`() {
        server(MockResponse().setResponseCode(502).setBody("""{"error":"room_auth"}""")) { door, server ->
            val given = door.watch().apply { cancel() }
            assertEquals(RoomDoor.Ended(RoomFault.LOST, false), given.run { })
            assertEquals(0, server.requestCount)
            assertEquals(RoomDoor.Ended(RoomFault.AUTH, false), door.watch().run { })
        }
        assertEquals(RoomDoor.Ended(RoomFault.REMOVED, false), RoomDoor(OkHttpClient()) { null }.watch().run { })
    }
}

// Lynx's own look-up of an element's prop setter, run on RoomUI.
class RoomPropsTest {
    @Test fun `Lynx finds the setter written for the room element`() {
        val find = PropsUpdater::class.java.getDeclaredMethod("findLynxUISetter", Class::class.java)
        find.isAccessible = true
        assertEquals(`RoomUI$$PropsSetter`::class.java, find.invoke(null, RoomUI::class.java).javaClass)
    }

    @Test fun `the props have their names`() {
        val named = RoomUI::class.java.declaredMethods.mapNotNull { it.getAnnotation(LynxProp::class.java)?.name }
        assertEquals(listOf("align", "attempt"), named.sorted())
    }
}
