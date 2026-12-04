package app.shelvr.save.platform

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.shelvr.kit.platform.push.ExpoPushMessage

class DebugPushReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val extras = intent.extras ?: return
        val data = extras.keySet().mapNotNull { key -> extras.getString(key)?.let { key to it } }.toMap()
        val message = ExpoPushMessage.from(data) ?: return
        resultCode = if (Notifications.show(context, message)) 1 else 0
    }
}
