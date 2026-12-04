package app.shelvr.save.push

import android.content.Context
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import app.shelvr.kit.AppEnvironment
import app.shelvr.kit.Backend
import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.SecretTokenVault
import app.shelvr.kit.push.PushDevice
import app.shelvr.kit.push.PushInstallation
import app.shelvr.kit.push.PushRegistrar
import app.shelvr.kit.push.PushTokenStore
import app.shelvr.kit.push.PushTransport
import app.shelvr.kit.push.UrlConnectionPushHttp
import app.shelvr.save.BuildConfig
import app.shelvr.save.KeystoreSecretStore
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class PushController(
    private val context: Context,
    environment: AppEnvironment,
    private val backend: Backend,
    private val session: AuthSession,
    scope: CoroutineScope,
) {
    val configured: Boolean = initializeFirebase(context)
    private val vault = SecretTokenVault(KeystoreSecretStore(context, "tokens"))
    private val installation by lazy {
        PushInstallation.load(context.noBackupFilesDir, KeystoreSecretStore(context, "push-install-secret"))
    }
    private val registrar = PushRegistrar(
        installation = { installation },
        store = PushTokenStore(KeystoreSecretStore(context, "push-registrations")),
        transport = PushTransport(environment.convexUrl),
        http = UrlConnectionPushHttp,
        device = AndroidPushDevice(context),
    )
    private val wake = MutableStateFlow(0)
    private val _outcome = MutableStateFlow<PushRegistrar.Outcome?>(null)

    val outcome: StateFlow<PushRegistrar.Outcome?> = _outcome.asStateFlow()

    init {
        PushNotifications.ensureChannels(context)
        if (configured) {
            val foreground = ProcessLifecycleOwner.get().lifecycle.currentStateFlow
                .map { it.isAtLeast(Lifecycle.State.STARTED) }
                .distinctUntilChanged()
            scope.launch {
                foreground.collect { active ->
                    if (!active) registrar.enteredBackground() else if (registrar.resumeAfterBackground()) refresh()
                }
            }
            scope.launch {
                combine(backend.status, foreground, wake) { status, active, _ -> status to active }.collectLatest { (status, active) ->
                    val run = status == Backend.Status.SIGNED_OUT || (status == Backend.Status.SIGNED_IN && active)
                    if (run) sync()
                }
            }
        }
    }

    fun refresh() {
        wake.update { it + 1 }
    }

    fun retryEnrollment() {
        registrar.retryEnrollment()
        refresh()
    }

    fun onNewToken(token: String) {
        registrar.receive(token)
        refresh()
    }

    fun permitsPresentation(fcmToken: String): Boolean = registrar.permitsPresentation(fcmToken, vault.read()?.token)

    private suspend fun sync() {
        try {
            _outcome.value = withContext(Dispatchers.IO) { registrar.sync(::bearer) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            _outcome.value = null
        }
    }

    private suspend fun bearer(): String? =
        if (backend.status.value == Backend.Status.SIGNED_IN) session.validToken() else null

    private class AndroidPushDevice(private val context: Context) : PushDevice {
        override val appId: String = context.packageName

        override fun notificationsAllowed(): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

        override suspend fun fcmToken(): String = withContext(Dispatchers.IO) {
            Tasks.await(FirebaseMessaging.getInstance().token, TOKEN_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        }

        override fun silence() = PushNotifications.clearRemote(context)

        override fun locale(): String = Locale.getDefault().toLanguageTag()

        override fun timezone(): String = TimeZone.getDefault().id
    }

    companion object {
        private const val TOKEN_TIMEOUT_SECONDS = 20L

        private fun initializeFirebase(context: Context): Boolean {
            if (FirebaseApp.getApps(context).isNotEmpty()) return true
            if (BuildConfig.FIREBASE_APP_ID.isEmpty()) return false
            val options = FirebaseOptions.Builder()
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .setApiKey(BuildConfig.FIREBASE_API_KEY)
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                .build()
            FirebaseApp.initializeApp(context, options)
            return true
        }
    }
}
