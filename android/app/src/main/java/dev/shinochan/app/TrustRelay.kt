package dev.shinochan.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle

// A send's notification opens this (not exported, nothing drawn), and this opens
// MainActivity with the send's id and the process's pass (TrustPass). MainActivity is exported
// (the launcher's), so another app could give it any extra: it opens a trust screen only for
// an intent that carries the pass, which only this process has. Its task affinity is none
// (the manifest): started while the app is not running, it is not the root of the app's task,
// and MainActivity's task stays in the recent apps.
class TrustRelay : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // From the recent apps the old intent comes again: no new pass for it.
        val fresh = intent?.let { it.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0 } == true
        val id = intent?.takeIf { fresh }?.getStringExtra(MainActivity.TRUST)?.takeIf { SendRules.ID.matches(it) }
        if (id != null) {
            startActivity(
                Intent(this, MainActivity::class.java)
                    .setData(Uri.parse("shinochan://send/$id"))
                    .putExtra(MainActivity.TRUST, id)
                    .putExtra(MainActivity.TRUST_PASS, TrustPass.value)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
        }
        finish()
    }

    companion object {
        fun intent(context: Context, id: String): Intent =
            Intent(context, TrustRelay::class.java)
                .setData(Uri.parse("shinochan://send/$id"))
                .putExtra(MainActivity.TRUST, id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
