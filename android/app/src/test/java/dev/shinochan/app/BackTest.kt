package dev.shinochan.app

import androidx.activity.BackEventCompat.Companion.EDGE_LEFT
import androidx.activity.BackEventCompat.Companion.EDGE_RIGHT
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackTest {
    @Test fun `only a finger from the left edge is one`() {
        assertTrue(Back.fromLeft(EDGE_LEFT, 1_200f))
        assertFalse(Back.fromLeft(EDGE_RIGHT, 1_200f))
        assertFalse(Back.fromLeft(EDGE_LEFT, 0f))
        assertFalse(Back.fromLeft(EDGE_LEFT, Float.NaN))
    }
}
