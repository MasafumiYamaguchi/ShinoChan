package dev.shinochan.app

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View

// The room's screen: the last whole picture, moved and magnified by the fingers (RoomZoom).
// The reader thread hands pictures in (show); the drawing and the fingers are the main thread's.
class RoomView(context: Context) : View(context) {
    private val lock = Any()
    private var picture: Bitmap? = null
    private val zoom = RoomZoom()
    private val matrix = Matrix()
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

    private val pinch = ScaleGestureDetector(
        context,
        object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(d: ScaleGestureDetector): Boolean {
                zoom.zoomBy(d.scaleFactor, d.focusX, d.focusY)
                invalidate()
                return true
            }
        },
    ).apply { isQuickScaleEnabled = false }

    private val drag = GestureDetector(
        context,
        object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent) = true

            override fun onScroll(from: MotionEvent?, to: MotionEvent, dx: Float, dy: Float): Boolean {
                zoom.pan(-dx, -dy)
                invalidate()
                return true
            }

            override fun onDoubleTap(e: MotionEvent): Boolean {
                zoom.doubleTap(e.x, e.y)
                invalidate()
                return true
            }
        },
    ).apply { setIsLongpressEnabled(false) }

    init {
        contentDescription = "部屋の画面"
    }

    // Where a whole picture shorter than the view lies: at its top, or in its middle.
    fun alignTop(on: Boolean) {
        zoom.alignTop = on
        invalidate()
    }

    // A whole picture, copied. Any thread. wanted: asked under the lock, so that nothing of a
    // connection that was given up comes after clear().
    fun show(next: Bitmap, wanted: () -> Boolean) {
        synchronized(lock) {
            if (!wanted()) return
            val old = picture
            val into = if (old != null && old.width == next.width && old.height == next.height) {
                old
            } else {
                Bitmap.createBitmap(next.width, next.height, Bitmap.Config.ARGB_8888).also { picture = it }
            }
            Canvas(into).drawBitmap(next, 0f, 0f, null)
        }
        postInvalidate()
    }

    fun hasPicture(): Boolean = synchronized(lock) { picture != null }

    fun clear() {
        synchronized(lock) { picture = null }
        postInvalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) = zoom.view(w, h)

    override fun onDraw(canvas: Canvas) {
        synchronized(lock) {
            val shown = picture ?: return
            zoom.image(shown.width, shown.height)
            if (!zoom.ready) return
            matrix.setScale(zoom.scale, zoom.scale)
            matrix.postTranslate(zoom.left, zoom.top)
            // The page's own views do not all clip their children.
            canvas.clipRect(0, 0, width, height)
            canvas.drawBitmap(shown, matrix, paint)
        }
    }

    @SuppressLint("ClickableViewAccessibility") // Nothing here is a click.
    override fun onTouchEvent(event: MotionEvent): Boolean {
        // A drag is the room's, not a scroll of what the page has around it.
        if (event.actionMasked == MotionEvent.ACTION_DOWN) parent?.requestDisallowInterceptTouchEvent(true)
        pinch.onTouchEvent(event)
        drag.onTouchEvent(event)
        return true
    }
}
