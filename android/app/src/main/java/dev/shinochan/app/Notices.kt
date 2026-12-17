package dev.shinochan.app

import android.Manifest.permission.POST_NOTIFICATIONS
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.toBitmap

// What a notification says, apart from Android: tested on its own (NoticesTest.kt).
data class Look(
    val channel: String,
    val title: String,
    val text: String,
)

object Looks {
    // The phone's channels, one per kind (a test goes with the replies).
    data class Channel(val id: String, val name: String, val importance: Int)

    val CHANNELS = listOf(
        Channel("reply", "しのの返事", NotificationManager.IMPORTANCE_DEFAULT),
        Channel("reminder", "リマインダー", NotificationManager.IMPORTANCE_HIGH),
        Channel("talk", "しのから", NotificationManager.IMPORTANCE_LOW),
        // A mini-app she was asked for is made (or could not be).
        Channel("app", "しのの道具", NotificationManager.IMPORTANCE_DEFAULT),
        // A mail she made ready waits for 「送る」 on this phone.
        Channel("send", "送る前の確認", NotificationManager.IMPORTANCE_HIGH),
    )

    private val TITLE = mapOf(
        "reply" to "しのの返事",
        "reminder" to "リマインダー",
        "talk" to "しのから",
        "test" to "テスト通知",
        "app" to "しのの道具",
        "send" to "送る前の確認",
    )

    const val FAILED = "応答の生成に失敗しました"
    const val CONTENTLESS = "お知らせがあります（本文の取得に失敗）"

    // On the lock screen: that there is one, not what it says.
    const val PUBLIC = "しのからお知らせ"

    fun channelOf(kind: String) = if (kind == "test") "reply" else kind

    fun of(notice: Notice): Look {
        return Look(channelOf(notice.kind), TITLE[notice.kind] ?: PUBLIC, notice.text ?: FAILED)
    }

    fun contentless(signal: Signal) = Look(channelOf(signal.kind), TITLE[signal.kind] ?: PUBLIC, CONTENTLESS)

    // What a tap opens instead of the conversation: a mail's confirm screen.
    fun sendOf(notice: Notice): String? =
        if (notice.kind == "send" && !notice.badSendId) notice.sendId ?: notice.id else null

    fun sendOf(signal: Signal): String? = if (signal.kind == "send") signal.id else null
}

// The phone's notifications of her notices. Each is tagged with its notice's id, so that it
// can be replaced (the words came after all) and taken away (seen in the app).
object Notices {
    private const val ID = 1

    // Beside the words: the app's own icon, as the launcher draws it (its art from makeIcon in
    // build.gradle.kts, or the placeholder where the art is not there). The small icon stays
    // ic_notice: Android paints that one in one colour by its alpha, and the art has none.
    @Volatile private var face: Bitmap? = null

    private fun face(context: Context): Bitmap? = face ?: try {
        val size = context.resources.getDimensionPixelSize(android.R.dimen.notification_large_icon_width)
        ContextCompat.getDrawable(context, R.mipmap.ic_launcher)?.toBitmap(size, size)?.also { face = it }
    } catch (e: RuntimeException) {
        null
    }

    fun channels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannels(
            Looks.CHANNELS.map { NotificationChannel(it.id, it.name, it.importance) },
        )
    }

    // Before Android 13 there is nothing to ask: only whether they were turned off.
    fun allowed(context: Context): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, POST_NOTIFICATIONS) == PERMISSION_GRANTED)

    // send: a mail's id, whose trust screen a tap opens (not the conversation).
    fun show(context: Context, id: String, look: Look, send: String? = null) {
        if (!allowed(context)) return
        channels(context)
        // One intent per notice: its own data, so that Android does not take one for another.
        // A send's opens its trust screen in the page (MainActivity, TrustHost).
        val tapped = if (send != null) {
            Intent(context, MainActivity::class.java)
                .setData(Uri.parse("shinochan://send/$id"))
                .putExtra(MainActivity.TRUST, send)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        } else {
            Intent(context, MainActivity::class.java)
                .setData(Uri.parse("shinochan://notice/$id"))
                .putExtra(MainActivity.NOTICE, id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val open = PendingIntent.getActivity(
            context,
            0,
            tapped,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val icon = face(context)
        val hidden = NotificationCompat.Builder(context, look.channel)
            .setSmallIcon(R.drawable.ic_notice)
            .setLargeIcon(icon)
            .setContentTitle(Looks.PUBLIC)
            .build()
        val shown = NotificationCompat.Builder(context, look.channel)
            .setSmallIcon(R.drawable.ic_notice)
            .setLargeIcon(icon)
            .setContentTitle(look.title)
            .setContentText(look.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(look.text))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden)
            .setCategory(
                when (look.channel) {
                    "reminder" -> Notification.CATEGORY_REMINDER
                    "send" -> Notification.CATEGORY_STATUS
                    else -> Notification.CATEGORY_MESSAGE
                },
            )
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(id, ID, shown)
        } catch (e: SecurityException) {
            // Taken away between the check and now.
        }
    }

    // Takes away the app's notifications, all but these.
    fun clearExcept(context: Context, keep: Set<String>) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        for (one in manager.activeNotifications) {
            val tag = one.tag ?: continue
            if (one.id == ID && tag !in keep) manager.cancel(tag, ID)
        }
    }
}
