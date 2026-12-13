package dev.shinochan.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RulesTest {
    @Test fun `a family of the page has its packed file, and no other has one`() {
        val files = listOf("MPLUSRounded1c-Bold.subset.1a.ttf", "MPLUSRounded1c-ExtraBold.subset.2b.ttf")
        assertEquals(files[0], Page.fontFile("ShinoRounded-700", files))
        assertEquals(files[1], Page.fontFile("ShinoRounded-800", files))
        assertNull(Page.fontFile("ShinoRounded-400", files))
        assertNull(Page.fontFile("sans-serif", files))
    }

    @Test
    fun `a picked file is text by its type or its ending`() {
        assertTrue(TextPicker.isText("memo", "text/plain"))
        assertTrue(TextPicker.isText("a.json", "application/json"))
        assertTrue(TextPicker.isText("README.MD", "application/octet-stream"))
        assertTrue(TextPicker.isText("list.csv", null))
        assertFalse(TextPicker.isText("cat.jpg", "image/jpeg"))
        assertFalse(TextPicker.isText("md", null))
    }

    @Test
    fun `a picked file is taken up to 64 KB, as UTF-8`() {
        val limit = TextPicker.MAX_BYTES
        val full = ByteArray(limit) { 'a'.code.toByte() }
        assertEquals(limit, TextPicker.decode("a.txt", full).text?.length)
        val over = TextPicker.readSome(ByteArray(limit * 2).inputStream())
        assertEquals(limit + 1, over.size)
        assertEquals("too-big", TextPicker.decode("a.txt", over).refusal)
        assertEquals(Picked("a.txt", "ただいま"), TextPicker.decode("a.txt", "﻿ただいま".toByteArray()))
        assertEquals("", TextPicker.decode("a.txt", ByteArray(0)).text)
        assertEquals("not-text", TextPicker.decode("a.txt", "ただいま".toByteArray(charset("Shift_JIS"))).refusal)
        assertEquals("not-text", TextPicker.decode("a.txt", byteArrayOf(65, 0, 66)).refusal)
    }

    @Test
    fun `a picture is made small enough, never bigger, and keeps its shape`() {
        assertEquals(1280 to 960, ImagePicker.within(4032, 3024, 1280))
        assertEquals(960 to 1280, ImagePicker.within(3024, 4032, 1280))
        assertEquals(640 to 480, ImagePicker.within(640, 480, 1280))
        assertEquals(1280 to 1, ImagePicker.within(20_000, 5, 1280))
    }

    @Test
    fun `the Japanese model is there, can be fetched, or is not for this phone`() {
        assertEquals("ready", Ear.modelState(listOf("en-US", "ja-JP"), listOf("ja-JP")))
        assertEquals("no-model", Ear.modelState(listOf("en-US"), listOf("ja-JP")))
        assertEquals("unsupported", Ear.modelState(listOf("en-US"), listOf("jam-JM")))
    }

    @Test
    fun `fonts come from the packed page, and from nowhere else`() {
        assertEquals("lynx/static/font/a.subset.1f.ttf", Page.fontAsset("webpack:///static/font/a.subset.1f.ttf"))
        assertEquals("lynx/static/font/a.ttf", Page.fontAsset("/static/font/a.ttf"))
        assertNull(Page.fontAsset("https://my-pc.example.ts.net/static/font/a.ttf"))
        assertNull(Page.fontAsset("webpack:///static/font/../../x.ttf"))
        assertNull(Page.fontAsset("data:font/ttf;base64,AAAA"))
    }

    @Test
    fun `insets are in the page's px`() {
        val props = HostProps.of(top = 136, bottom = 63, density = 2.625f, dark = true).toMap()
        assertEquals(52, props["safeAreaTop"])
        assertEquals(24, props["safeAreaBottom"])
        assertEquals("dark", props["theme"])
        assertEquals("shinochan", props["host"])
    }
}
