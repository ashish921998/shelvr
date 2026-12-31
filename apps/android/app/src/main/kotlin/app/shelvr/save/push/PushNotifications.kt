package app.shelvr.save.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import app.shelvr.kit.push.ExpoPushMessage
import app.shelvr.kit.push.PushChannel
import app.shelvr.save.MainActivity
import app.shelvr.save.R
import java.util.concurrent.ConcurrentHashMap

object PushNotifications {
    const val TAG = "shelvr-remote"
    private val issued = ConcurrentHashMap.newKeySet<Int>()

    fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val channels = PushChannel.entries.map { channel ->
            val importance = if (channel == PushChannel.FALLBACK) {
                NotificationManager.IMPORTANCE_HIGH
            } else {
                NotificationManager.IMPORTANCE_DEFAULT
            }
            NotificationChannel(channel.id, context.getString(name(channel)), importance).apply {
                if (channel.vibrates) {
                    enableVibration(true)
                    if (channel != PushChannel.FALLBACK) vibrationPattern = PushChannel.VIBRATION
                }
            }
        }
        manager.createNotificationChannels(channels)
    }

    fun show(context: Context, message: ExpoPushMessage, id: String): Int? {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return null
        val open = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .apply { message.data.forEach { (name, value) -> putExtra(name, value) } }
        val tag = message.tag ?: id
        val content = PendingIntent.getActivity(
            context,
            tag.hashCode(),
            open,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(context, message.channel.id)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(message.title)
            .setContentText(message.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message.text))
            .setAutoCancel(true)
            .setContentIntent(content)
            .build()
        return try {
            issued += tag.hashCode()
            manager.notify(TAG, tag.hashCode(), notification)
            tag.hashCode()
        } catch (_: SecurityException) {
            null
        }
    }

    fun cancel(context: Context, id: Int) {
        NotificationManagerCompat.from(context).cancel(TAG, id)
    }

    fun clearRemote(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        issued.toList().forEach {
            manager.cancel(TAG, it)
            issued -= it
        }
        manager.activeNotifications
            .filterNot { PushChannel.keptOnSilence(it.notification.channelId) }
            .forEach { manager.cancel(it.tag, it.id) }
    }

    private fun name(channel: PushChannel): Int = when (channel) {
        PushChannel.WEEKLY_SHELF -> R.string.notifications_weeklyShelf
        PushChannel.SAVE_REMINDERS -> R.string.notifications_remindersChannel
        PushChannel.PLAN_VOTES -> R.string.notifications_planVotesChannel
        PushChannel.TRIAL_REMINDER -> R.string.notifications_trialChannel
        PushChannel.FALLBACK -> R.string.channel_fallback
    }
}
