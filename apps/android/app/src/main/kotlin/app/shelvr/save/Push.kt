package app.shelvr.save

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.shelvr.kit.Backend
import app.shelvr.kit.push.DeviceRegistrar
import app.shelvr.kit.push.DeviceRegistration
import app.shelvr.kit.push.PushRegistration
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.convex.android.ConvexClientWithAuth
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

class ConvexDeviceRegistrar(private val client: ConvexClientWithAuth<String>) : DeviceRegistrar {
    override suspend fun register(device: DeviceRegistration) {
        client.mutation<String?>(
            "notifications:registerDevice",
            mapOf("token" to device.token, "platform" to "android", "locale" to device.locale, "timezone" to device.timezone),
        )
    }

    override suspend fun unregister(token: String) {
        client.mutation<String?>("notifications:unregisterDevice", mapOf("token" to token))
    }
}

class PushController(
    private val context: Context,
    private val backend: Backend,
    private val registration: PushRegistration,
    private val scope: CoroutineScope,
) {
    enum class Status { NotConfigured, SignedOut, NeedsPermission, Registering, Registered, Failed }

    private val configured = FirebaseApp.getApps(context).isNotEmpty()
    private val permitted = MutableStateFlow(notificationsAllowed())
    private val tokenChanged = MutableStateFlow(0)
    private val _status = MutableStateFlow(if (configured) Status.SignedOut else Status.NotConfigured)

    val status: StateFlow<Status> = _status.asStateFlow()

    fun start() {
        if (!configured) return
        createChannels(context)
        scope.launch {
            combine(backend.state, permitted, tokenChanged) { state, allowed, _ -> state to allowed }.collectLatest { (state, allowed) ->
                when {
                    state !is Backend.State.SignedIn -> {
                        registration.forget()
                        _status.value = Status.SignedOut
                    }
                    !allowed -> _status.value = Status.NeedsPermission
                    else -> register(state.userId)
                }
            }
        }
    }

    fun permissionChanged() {
        permitted.value = notificationsAllowed()
    }

    fun tokenRotated() {
        tokenChanged.value++
    }

    suspend fun beforeSignOut() {
        if (!configured || backend.state.value !is Backend.State.SignedIn) return
        withTimeoutOrNull(SIGN_OUT_TIMEOUT_MILLIS) {
            try {
                registration.unregister()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.w(TAG, "unregister failed: ${error.javaClass.simpleName}")
            }
        }
    }

    private suspend fun register(userId: String) {
        var wait = 2_000L
        while (true) {
            _status.value = Status.Registering
            try {
                registration.register(userId, FirebaseMessaging.getInstance().token.await())
                _status.value = Status.Registered
                return
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.w(TAG, "registration failed: ${error.javaClass.simpleName}")
                _status.value = Status.Failed
                delay(wait)
                wait = (wait * 2).coerceAtMost(60_000L)
            }
        }
    }

    private fun notificationsAllowed(): Boolean =
        (
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            ) && NotificationManagerCompat.from(context).areNotificationsEnabled()

    private companion object {
        const val TAG = "ShelvrPush"
        const val SIGN_OUT_TIMEOUT_MILLIS = 5_000L
    }
}

private suspend fun <T> Task<T>.await(): T = suspendCancellableCoroutine { continuation ->
    addOnCompleteListener { task ->
        val error = task.exception
        when {
            error != null -> continuation.resumeWithException(error)
            task.isCanceled -> continuation.cancel()
            else -> continuation.resume(task.result)
        }
    }
}

private val CHANNELS = listOf(
    "weekly-shelf" to R.string.channel_weekly_shelf,
    "save-reminders" to R.string.channel_save_reminders,
    "plan-votes" to R.string.channel_plan_votes,
)

fun createChannels(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannels(
        CHANNELS.map { (id, name) ->
            NotificationChannel(id, context.getString(name), NotificationManager.IMPORTANCE_DEFAULT).apply {
                vibrationPattern = longArrayOf(0, 150)
            }
        },
    )
}

class ShelvrMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        (application as ShelvrApplication).push.tokenRotated()
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val title = message.notification?.title ?: data["title"]
        val body = message.notification?.body ?: data["message"]
        if (title == null && body == null) return
        val channel = (message.notification?.channelId ?: data["channelId"])?.takeIf { id -> CHANNELS.any { it.first == id } }
            ?: CHANNELS.first().first
        createChannels(this)
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (allowed) NotificationManagerCompat.from(this).notify(message.messageId ?: System.currentTimeMillis().toString(), 0, notification)
    }
}
