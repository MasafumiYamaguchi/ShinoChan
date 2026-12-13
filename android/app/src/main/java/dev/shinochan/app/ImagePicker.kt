package dev.shinochan.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

class PickedImage(val name: String, val width: Int, val height: Int, val jpeg: ByteArray)

// What came of one choice: a picture, why not, or neither (nothing was chosen).
data class ImageAnswer(val image: PickedImage? = null, val refusal: String? = null)

// One picture through the phone's photo picker: the app gets that picture and can see no
// other, so it needs no storage permission. It is drawn again and written as a small JPEG,
// so nothing that was in the file besides the picture (the place, the camera) goes along.
class ImagePicker(private val activity: ComponentActivity) {
    private var answer: ((ImageAnswer) -> Unit)? = null
    private val picker = activity.registerForActivityResult(PickVisualMedia(), ::chosen)

    fun pick(done: (ImageAnswer) -> Unit) = activity.runOnUiThread {
        // One picker at a time: a second tap gets nothing.
        if (answer != null) return@runOnUiThread done(ImageAnswer())
        answer = done
        picker.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
    }

    private fun chosen(uri: Uri?) {
        val done = answer ?: return
        answer = null
        if (uri == null) return done(ImageAnswer())
        Thread {
            done(
                try {
                    ImageAnswer(read(uri))
                } catch (e: Exception) {
                    // Not a picture, a broken one, or whatever the app that has it throws.
                    ImageAnswer(refusal = "unreadable")
                },
            )
        }.start()
    }

    private fun read(uri: Uri): PickedImage {
        val source = ImageDecoder.createSource(activity.contentResolver, uri)
        // Turned the way the camera was held, and already small: a 200 MP photo must not be
        // in memory as a whole.
        val decoded = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            val (width, height) = within(info.size.width, info.size.height, LONG_SIDE)
            decoder.setTargetSize(width, height)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
        }
        val name = activity.contentResolver.nameOf(uri) ?: "image"
        var side = maxOf(decoded.width, decoded.height)
        while (true) {
            val (width, height) = within(decoded.width, decoded.height, side)
            val drawn = draw(decoded, width, height)
            for (quality in QUALITIES) {
                val jpeg = ByteArrayOutputStream().also { drawn.compress(Bitmap.CompressFormat.JPEG, quality, it) }
                if (jpeg.size() <= MAX_BYTES) return PickedImage(name, width, height, jpeg.toByteArray())
            }
            side = side * 3 / 4
        }
    }

    // On white: JPEG has no see-through, and would make it black.
    private fun draw(from: Bitmap, width: Int, height: Int): Bitmap {
        val to = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        Canvas(to).run {
            drawColor(Color.WHITE)
            drawBitmap(Bitmap.createScaledBitmap(from, width, height, true), 0f, 0f, null)
        }
        return to
    }

    companion object {
        const val LONG_SIDE = 1280
        const val MAX_BYTES = 600 * 1000
        private val QUALITIES = intArrayOf(85, 75, 65, 50)

        // The size with the long side at most `side`.
        fun within(width: Int, height: Int, side: Int): Pair<Int, Int> {
            val long = maxOf(width, height)
            if (long <= side) return width to height
            fun scaled(n: Int) = (n.toDouble() * side / long).roundToInt().coerceAtLeast(1)
            return scaled(width) to scaled(height)
        }
    }
}
