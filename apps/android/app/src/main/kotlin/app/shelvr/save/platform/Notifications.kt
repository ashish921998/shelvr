package app.shelvr.save.platform

import android.Manifest
import android.app.NotificationChannel as AndroidChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import app.shelvr.kit.platform.push.ExpoPushMessage
import app.shelvr.kit.platform.push.NotificationChannel
import app.shelvr.kit.platform.push.PushNotificationOpen
import app.shelvr.save.BuildConfig
import app.shelvr.save.MainActivity
import app.shelvr.save.R

object Notifications {
    const val EXTRA_OPENED = "app.shelvr.save.NOTIFICATION_OPENED"

    fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        for (channel in NotificationChannel.entries) {
            if (channel == NotificationChannel.FALLBACK && manager.getNotificationChannel(channel.id) == null) continue
            manager.createNotificationChannel(androidChannel(context, channel))
        }
    }

    private fun androidChannel(context: Context, channel: NotificationChannel): AndroidChannel {
        val importance = if (channel.high) NotificationManager.IMPORTANCE_HIGH else NotificationManager.IMPORTANCE_DEFAULT
        return AndroidChannel(channel.id, channelName(context, channel), importance).apply {
            if (channel.vibrates) {
                enableVibration(true)
                vibrationPattern = NotificationChannel.VIBRATION
            }
        }
    }

    private fun channelName(context: Context, channel: NotificationChannel): String = context.getString(
        when (channel) {
            NotificationChannel.WEEKLY_SHELF -> R.string.notifications_weeklyShelf
            NotificationChannel.SAVE_REMINDERS -> R.string.notifications_remindersChannel
            NotificationChannel.PLAN_VOTES -> R.string.notifications_planVotesChannel
            NotificationChannel.TRIAL_REMINDER -> R.string.notifications_trialChannel
            NotificationChannel.FALLBACK -> R.string.notification_channel_fallback
        },
    )

    fun show(context: Context, message: ExpoPushMessage): Boolean {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            android.os.Build.VERSION.SDK_INT >= 33
        ) {
            return false
        }
        val manager = context.getSystemService(NotificationManager::class.java) ?: return false
        if (manager.getNotificationChannel(message.channel.id) == null) {
            manager.createNotificationChannel(androidChannel(context, message.channel))
        }
        val notification = NotificationCompat.Builder(context, message.channel.id)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(message.title)
            .setContentText(message.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message.text))
            .setAutoCancel(true)
            .setContentIntent(tapIntent(context, message))
            .build()
        return runCatching {
            NotificationManagerCompat.from(context).notify(message.tag, message.tag?.hashCode() ?: System.nanoTime().toInt(), notification)
        }.isSuccess
    }

    private fun tapIntent(context: Context, message: ExpoPushMessage): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            message.open?.let { data = it.deepLink(BuildConfig.APP_SCHEME).toUri() }
            putExtra(EXTRA_OPENED, true)
            for ((key, value) in message.data) putExtra(key, value)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            context,
            (message.tag ?: message.open?.url ?: "").hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun opened(intent: Intent?): PushNotificationOpen? {
        val extras = intent?.extras ?: return null
        if (!extras.getBoolean(EXTRA_OPENED) && !extras.containsKey("google.message_id")) return null
        return PushNotificationOpen.from(extras.strings())
    }

    private fun Bundle.strings(): Map<String, Any?> = keySet().associateWith { key -> getString(key) }
}
