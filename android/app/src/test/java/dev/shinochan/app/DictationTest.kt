package dev.shinochan.app

import org.junit.Assert.assertEquals
import org.junit.Test

class DictationTest {
    private var clock = 0L
    private val said = mutableListOf<String>()
    private val d = Dictation({ clock }) { type, value -> said += if (value == null) type else "$type $value" }

    @Test
    fun `partial words, the text, the end, and nothing after it`() {
        d.heard("ただ")
        d.heard("ただ")
        d.heard(" ")
        d.heard("ただいま")
        d.result("ただいま。")
        d.heard("x")
        d.error("failed")
        d.end()
        assertEquals(listOf("partial ただ", "partial ただいま", "final ただいま。", "end"), said)
    }

    @Test
    fun `an empty result after good partial ones is those`() {
        d.heard("ただいま")
        d.result("")
        assertEquals(listOf("partial ただいま", "final ただいま", "end"), said)
    }

    @Test
    fun `nothing at all is an error`() {
        d.result(null)
        assertEquals(listOf("error nothing-heard", "end"), said)
    }

    @Test
    fun `an error keeps the words only when it was stopped or fell silent`() {
        d.heard("ただいま")
        d.stopping()
        d.error("failed")
        assertEquals(listOf("partial ただいま", "final ただいま", "end"), said)
        said.clear()
        Dictation({ 0 }) { type, value -> said += if (value == null) type else "$type $value" }.run {
            heard("ただ")
            error("busy")
        }
        assertEquals(listOf("partial ただ", "error busy", "end"), said)
    }

    @Test
    fun `the level is 0 to 1, at most 10 a second`() {
        for (t in 0L..350L step 10) {
            clock = t
            d.level(4f)
        }
        clock = 1000
        d.level(-9f)
        clock = 2000
        d.level(99f)
        assertEquals(List(4) { "level 0.5" } + listOf("level 0.0", "level 1.0"), said)
    }
}
