package dev.shinochan.app

import android.content.Context
import android.view.View
import com.lynx.tasm.behavior.Behavior
import com.lynx.tasm.behavior.LynxContext
import com.lynx.tasm.behavior.LynxProp
import com.lynx.tasm.behavior.StylesDiffMap
import com.lynx.tasm.behavior.ui.LynxBaseUI
import com.lynx.tasm.behavior.ui.LynxUI
import com.lynx.tasm.behavior.ui.`LynxUI$$PropsSetter`
import com.lynx.tasm.event.LynxDetailEvent

// <shino-room>: her room's screen in the page, to look at only. Connected while it is there
// (RoomHost). Props: align ("top" | "center"), attempt (a new number connects anew). Event:
// bindstate, with {state: "connecting" | "live" | "again" | "failed", words?}.
object RoomElement {
    fun behavior(host: RoomHost): Behavior = object : Behavior("shino-room") {
        override fun createUI(context: LynxContext): LynxUI<*> = RoomUI(context, host)
    }
}

class RoomUI(context: LynxContext, host: RoomHost) : LynxUI<RoomView>(context) {
    private val session = host.Session(view, ::say)

    // The first one is where the page starts counting, not a wish to connect again.
    private var attempt: Int? = null

    init {
        // A finger on something the page has over the room does not move it.
        TextBoxes.guard(this)
        view.addOnAttachStateChangeListener(
            object : View.OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(v: View) = session.attach()

                override fun onViewDetachedFromWindow(v: View) = session.detach()
            },
        )
    }

    // Called by LynxUI's constructor: nothing of this class is there yet.
    override fun createView(context: Context) = RoomView(context)

    @LynxProp(name = "align")
    fun setAlign(align: String?) = view.alignTop(align == "top")

    @LynxProp(name = "attempt")
    fun setAttempt(next: Int) {
        val before = attempt
        attempt = next
        if (before != null && before != next) session.again()
    }

    override fun destroy() {
        session.detach()
        super.destroy()
    }

    private fun say(state: String, words: String?) {
        val event = LynxDetailEvent(sign, "state")
        event.addDetail("state", state)
        words?.let { event.addDetail("words", it) }
        lynxContext.eventEmitter.sendCustomEvent(event)
    }
}

// What Lynx's annotation processor would write for RoomUI, as its own elements have. Lynx
// finds it by this name. Without it Lynx reads the annotations at run time, but a debug
// build (Lynx debugging on) throws instead.
@Suppress("ClassName")
class `RoomUI$$PropsSetter` : `LynxUI$$PropsSetter`() {
    override fun setProperty(ui: LynxBaseUI, name: String, props: StylesDiffMap) {
        when (name) {
            "align" -> (ui as RoomUI).setAlign(props.getString(name))
            "attempt" -> (ui as RoomUI).setAttempt(props.getInt(name, 0))
            else -> super.setProperty(ui, name, props)
        }
    }
}
