package app.shelvr.save.push

import android.content.Context
import androidx.core.app.NotificationManagerCompat
import androidx.core.os.LocaleListCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import app.shelvr.kit.AppEnvironment
import app.shelvr.kit.Backend
import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.AuthTokens
import app.shelvr.kit.push.ExpoPushMessage
import app.shelvr.kit.push.PushDevice
import app.shelvr.kit.push.PushInstallation
import app.shelvr.kit.push.PushLocale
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
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class PushController(
    private val context: Context,
    environment: AppEnvironment,
    private val backend: Backend,
    private val session: AuthSession,
    scope: CoroutineScope,
) {
    val configured: Boolean = initializeFirebase(context)
    private val registrations = PushTokenStore(KeystoreSecretStore(context, "push-registrations"))
    private val installation by lazy {
        PushInstallation.load(context.noBackupFilesDir, KeystoreSecretStore(context, "push-install-secret"), registrations)
    }
    private val registrar = PushRegistrar(
        installation = { installation },
        store = registrations,
        transport = PushTransport(environment.convexUrl),
        http = UrlConnectionPushHttp,
        device = AndroidPushDevice(context),
    )
    private val wake = MutableStateFlow(0)
    private val blockedSession = MutableStateFlow<Backend.Session?>(null)

    val previousAccountBlocked: StateFlow<Boolean> = combine(blockedSession, backend.state, backend.sessions) { blocked, _, _ ->
        blocked != null && blocked == backend.currentSession
    }.stateIn(scope, SharingStarted.Eagerly, false)

    init {
        if (configured) {
            PushNotifications.ensureChannels(context)
            val foreground = ProcessLifecycleOwner.get().lifecycle.currentStateFlow
                .map { it.isAtLeast(Lifecycle.State.STARTED) }
                .distinctUntilChanged()
            backend.onLocalSignOut { departing ->
                registrar.suspendEnrollment()
                registrar.departing(departing).takeIf { it.isNotEmpty() }?.let { PushTokenWorker.scheduleRevocation(context, it) }
            }
            scope.launch {
                backend.state.collect { if (it == Backend.State.SignedOut && backend.state.value == it) registrar.suspendEnrollment() }
            }
            scope.launch {
                combine(backend.state, foreground, wake) { state, active, _ -> state to active }.collectLatest { (state, active) ->
                    val run = state == Backend.State.SignedOut || (state is Backend.State.SignedIn && active)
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
        PushTokenWorker.schedule(context)
        refresh()
    }

    suspend fun registerInBackground(): Boolean {
        if (!configured || session.storedToken() == null) return true
        val outcome = withTimeoutOrNull(BACKGROUND_BUDGET_MILLIS) {
            withContext(Dispatchers.IO) { registrar.sync { session.validToken() } }
        }
        return outcome != null && outcome != PushRegistrar.Outcome.SUPERSEDED
    }

    suspend fun revokeInBackground(registrations: Set<String>): Boolean {
        if (!configured) return true
        return try {
            withTimeoutOrNull(BACKGROUND_BUDGET_MILLIS) {
                withContext(Dispatchers.IO) { registrar.revoke(registrations) }
            } != null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }
    }

    suspend fun accountSentTo(registration: String): String? = withContext(Dispatchers.IO) {
        session.storedToken()?.takeIf { registrar.sentToSession(it, registration) }?.let(AuthTokens::ownerId)
    }

    suspend fun permitsPresentation(fcmToken: String, message: ExpoPushMessage): Boolean =
        registrar.permitsPresentation(fcmToken, session.storedToken(), message.registrationId)

    private suspend fun sync() {
        val owner = backend.currentSession
        try {
            val outcome = withContext(Dispatchers.IO) { registrar.sync(::bearer) }
            blockedSession.value = owner.takeIf { outcome == PushRegistrar.Outcome.BLOCKED }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            blockedSession.value = null
        }
    }

    private suspend fun bearer(): String? =
        if (backend.state.value is Backend.State.SignedIn) session.validToken() else null

    private class AndroidPushDevice(private val context: Context) : PushDevice {
        override val appId: String = context.packageName

        override fun notificationsAllowed(): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

        override suspend fun fcmToken(): String = withContext(Dispatchers.IO) {
            Tasks.await(FirebaseMessaging.getInstance().token, TOKEN_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        }

        override fun silence() = PushNotifications.clearRemote(context)

        override fun locale(): String =
            PushLocale.resolve(LocaleListCompat.getDefault().toLanguageTags().split(",").filter { it.isNotEmpty() })

        override fun timezone(): String = TimeZone.getDefault().id
    }

    companion object {
        private const val TOKEN_TIMEOUT_SECONDS = 20L
        private const val BACKGROUND_BUDGET_MILLIS = 120_000L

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
