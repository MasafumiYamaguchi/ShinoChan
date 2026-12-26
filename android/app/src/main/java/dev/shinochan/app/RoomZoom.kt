package dev.shinochan.app

// Where the room's picture is in its view: fit whole, then magnified 1 to 6 times. Kept as the
// picture's point in the middle of the view, so a new size of the view holds the place.
class RoomZoom {
    private var viewW = 0f
    private var viewH = 0f
    private var imageW = 0f
    private var imageH = 0f
    private var centerX = 0f
    private var centerY = 0f

    var zoom = 1f
        private set

    // A picture shorter than the view lies at its top, not in its middle.
    var alignTop = false

    // View pixels per picture pixel.
    val scale: Float
        get() = if (ready) minOf(viewW / imageW, viewH / imageH) * zoom else 0f

    // The picture's top left, in view pixels.
    val left: Float get() = viewW / 2 - centerX * scale
    val top: Float get() = if (alignTop && imageH * scale <= viewH) 0f else viewH / 2 - centerY * scale

    val ready: Boolean get() = viewW > 0 && viewH > 0 && imageW > 0 && imageH > 0

    fun view(width: Int, height: Int) {
        viewW = width.toFloat()
        viewH = height.toFloat()
        clamp()
    }

    // A picture of another size starts whole.
    fun image(width: Int, height: Int) {
        if (width.toFloat() == imageW && height.toFloat() == imageH) return
        imageW = width.toFloat()
        imageH = height.toFloat()
        zoom = 1f
        centerX = imageW / 2
        centerY = imageH / 2
        clamp()
    }

    // Magnified by factor, what is under the point (fx, fy) of the view staying there.
    fun zoomBy(factor: Float, fx: Float, fy: Float) = zoomTo(zoom * factor, fx, fy)

    fun zoomTo(next: Float, fx: Float, fy: Float) {
        if (!ready) return
        val before = scale
        val x = (fx - left) / before
        val y = (fy - top) / before
        zoom = next.coerceIn(MIN, MAX)
        centerX = x - (fx - viewW / 2) / scale
        centerY = y - (fy - viewH / 2) / scale
        clamp()
    }

    // The finger moved by (dx, dy): so does the picture.
    fun pan(dx: Float, dy: Float) {
        if (!ready) return
        centerX -= dx / scale
        centerY -= dy / scale
        clamp()
    }

    fun doubleTap(x: Float, y: Float) = zoomTo(if (zoom > 1.01f) MIN else TAP, x, y)

    // Smaller than the view: in its middle (or at its top, `top`). Larger: no gap at an edge.
    private fun clamp() {
        if (!ready) return
        centerX = hold(centerX, imageW, viewW / scale)
        centerY = hold(centerY, imageH, viewH / scale)
    }

    private fun hold(center: Float, image: Float, seen: Float): Float =
        if (image <= seen) image / 2 else center.coerceIn(seen / 2, image - seen / 2)

    companion object {
        const val MIN = 1f
        const val MAX = 6f
        const val TAP = 2.5f
    }
}
