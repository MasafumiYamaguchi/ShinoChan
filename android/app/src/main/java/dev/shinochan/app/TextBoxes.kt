package dev.shinochan.app

import android.annotation.SuppressLint
import android.view.MotionEvent
import com.lynx.tasm.behavior.Behavior
import com.lynx.tasm.behavior.LynxContext
import com.lynx.tasm.behavior.ui.LynxUI
import com.lynx.xelement.LynxUIInputAutoRegistry
import com.lynx.xelement.LynxUIInputShadowNodeAutoRegistry
import com.lynx.xelement.LynxUITextAreaAutoRegistry
import com.lynx.xelement.LynxUITextAreaShadowNodeAutoRegistry

// Lynx's own <input> and <textarea>, except that a touch meant for something over them does
// not reach them. They are Android's text boxes, and Android gives a touch to whatever takes
// it: a tap on the last line of the drawer also went to the message box under it, and the
// keyboard came up.
object TextBoxes {
    val behaviors: List<Behavior> = listOf(
        object : Behavior("input") {
            override fun createUI(context: LynxContext): LynxUI<*> =
                LynxUIInputAutoRegistry(context).also(::guard)

            override fun createShadowNode() = LynxUIInputShadowNodeAutoRegistry()
        },
        object : Behavior("textarea") {
            override fun createUI(context: LynxContext): LynxUI<*> =
                LynxUITextAreaAutoRegistry(context).also(::guard)

            override fun createShadowNode() = LynxUITextAreaShadowNodeAutoRegistry()
        },
    )

    // For any native view of ours under the page's things (also <shino-room>). Only the first
    // finger is asked about: one that lands later does not end the gesture.
    @SuppressLint("ClickableViewAccessibility") // It only ever takes a touch away.
    fun guard(box: LynxUI<*>) {
        var covered = false
        box.view.setOnTouchListener { _, event ->
            if (event.actionMasked == MotionEvent.ACTION_DOWN) covered = isCovered(box, event)
            covered
        }
    }

    // Whether Lynx, which knows what lies on top, finds something else at this place.
    private fun isCovered(box: LynxUI<*>, event: MotionEvent): Boolean {
        val page = box.lynxContext.lynxView ?: return false
        // In a window of its own nothing of the page is over it.
        if (box.view.rootView !== page.rootView) return false
        val at = IntArray(2).also(page::getLocationOnScreen)
        return box.lynxContext.uiBody.hitTest(event.rawX - at[0], event.rawY - at[1]) !== box
    }
}
