package gg.tk.sage

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable

/** What's behind the status bar and the navigation bar: the page's own colours, so it reaches the edges of the phone. */
class Edges : Drawable() {
    private val paint = Paint()
    var look: Look? = null
        set(value) {
            field = value
            invalidateSelf()
        }

    override fun draw(canvas: Canvas) {
        val look = look ?: return
        val middle = bounds.height() / 2f
        canvas.drawRect(0f, 0f, bounds.width().toFloat(), middle, paint.apply { color = look.top })
        canvas.drawRect(0f, middle, bounds.width().toFloat(), bounds.height().toFloat(), paint.apply { color = look.bottom })
    }

    override fun setAlpha(alpha: Int) = Unit
    override fun setColorFilter(filter: ColorFilter?) = Unit
    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}
