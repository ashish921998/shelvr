package app.shelvr.save.push

import app.shelvr.kit.push.ExpoPushMessage
import app.shelvr.save.ShelvrApplication
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking

class ShelvrMessagingService : FirebaseMessagingService() {
    private val push: PushController get() = (application as ShelvrApplication).push

    override fun onNewToken(token: String) {
        push.onNewToken(token)
    }

    override fun onMessageReceived(remote: RemoteMessage) {
        val notification = remote.notification?.let {
            mapOf("title" to it.title, "body" to it.body, "channelId" to it.channelId, "tag" to it.tag)
        }.orEmpty()
        val message = ExpoPushMessage.parse(remote.data, notification) ?: return
        val token = runCatching {
            Tasks.await(FirebaseMessaging.getInstance().token, TOKEN_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        }.getOrNull() ?: return
        if (!runBlocking { push.permitsPresentation(token, message) }) return
        val shown = PushNotifications.show(this, message, remote.messageId ?: UUID.randomUUID().toString()) ?: return
        if (!runBlocking { push.permitsPresentation(token, message) }) PushNotifications.cancel(this, shown)
    }

    private companion object {
        const val TOKEN_TIMEOUT_SECONDS = 10L
    }
}
