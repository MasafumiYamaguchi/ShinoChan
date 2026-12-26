package dev.shinochan.app

import java.io.EOFException
import java.io.IOException
import java.io.InputStream

// The framing of GET /v1/room/screen (docs/connection.md): u8 type, u32 length, payload, all
// big-endian. Read one message at a time from a stream that may hand out a byte at a time.
// What does not fit the contract ends the reading (BadFrame); unknown types are passed over.
sealed interface RoomMsg {
    data class Size(val width: Int, val height: Int) : RoomMsg

    // png: a whole PNG file, to be drawn with its top left at x, y. width, height: its own.
    class Rect(val x: Int, val y: Int, val width: Int, val height: Int, val png: ByteArray) : RoomMsg

    data object Frame : RoomMsg

    data object Ping : RoomMsg

    // 'lost', 'closing', 'removed'.
    data class End(val reason: String) : RoomMsg
}

class BadFrame(why: String) : IOException(why)

class RoomFrames(private val input: InputStream) {
    private var width = 0
    private var height = 0

    // null: the stream ended between two messages. EOFException: it ended inside one.
    fun next(): RoomMsg? {
        while (true) {
            val type = input.read()
            if (type < 0) return null
            val length = u32()
            if (length > MAX_LENGTH) throw BadFrame("length")
            val n = length.toInt()
            when (type) {
                SIZE -> return size(n)
                RECT -> return rect(n)
                FRAME -> return RoomMsg.Frame.also { empty(n) }
                PING -> return RoomMsg.Ping.also { empty(n) }
                END -> {
                    if (n > MAX_REASON) throw BadFrame("end")
                    return RoomMsg.End(String(bytes(n), Charsets.US_ASCII))
                }
                else -> skip(n)
            }
        }
    }

    private fun size(n: Int): RoomMsg {
        if (n != 4) throw BadFrame("size")
        val w = u16()
        val h = u16()
        if (w !in 1..MAX_SIDE || h !in 1..MAX_SIDE) throw BadFrame("size")
        width = w
        height = h
        return RoomMsg.Size(w, h)
    }

    // The PNG's own size is read from its header, so that nothing outside the screen (or
    // larger than it) is ever decoded.
    private fun rect(n: Int): RoomMsg {
        if (width == 0 || n < 4 + PNG_HEAD) throw BadFrame("rect")
        val x = u16()
        val y = u16()
        val png = bytes(n - 4)
        if (!PNG_START.indices.all { png[it] == PNG_START[it] }) throw BadFrame("png")
        val w = int(png, 16)
        val h = int(png, 20)
        if (w < 1 || h < 1 || w > width - x || h > height - y) throw BadFrame("outside")
        return RoomMsg.Rect(x, y, w, h, png)
    }

    private fun empty(n: Int) {
        if (n != 0) throw BadFrame("payload")
    }

    private fun byte(): Int = input.read().also { if (it < 0) throw EOFException() }

    private fun u16(): Int = (byte() shl 8) or byte()

    private fun u32(): Long = (u16().toLong() shl 16) or u16().toLong()

    private fun bytes(n: Int): ByteArray {
        val out = ByteArray(n)
        var at = 0
        while (at < n) {
            val got = input.read(out, at, n - at)
            if (got < 0) throw EOFException()
            at += got
        }
        return out
    }

    private fun skip(n: Int) {
        val waste = ByteArray(minOf(n, 8192))
        var left = n
        while (left > 0) {
            val got = input.read(waste, 0, minOf(left, waste.size))
            if (got < 0) throw EOFException()
            left -= got
        }
    }

    private fun int(b: ByteArray, at: Int): Int =
        (0 until 4).fold(0) { sum, i -> (sum shl 8) or (b[at + i].toInt() and 0xff) }

    companion object {
        const val MAX_LENGTH = 16L * 1024 * 1024
        const val MAX_SIDE = 4096
        private const val SIZE = 1
        private const val RECT = 2
        private const val FRAME = 3
        private const val PING = 4
        private const val END = 5
        private const val MAX_REASON = 64

        // The signature and the IHDR chunk's start, up to its width and height.
        private const val PNG_HEAD = 24
        private val PNG_START = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82)
    }
}
