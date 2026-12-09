package app.shelvr.save

import android.app.Application
import android.net.ConnectivityManager
import android.net.Network
import android.os.StrictMode
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import app.shelvr.kit.AppEnvironment
import app.shelvr.kit.Backend
import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.AuthTokens
import app.shelvr.kit.auth.ConvexHttpAuthTransport
import app.shelvr.kit.auth.OAuthFlow
import app.shelvr.kit.auth.SecretTokenVault
import app.shelvr.kit.auth.SignOutMarker
import app.shelvr.save.onboarding.OnboardingStore
import app.shelvr.save.platform.Analytics
import app.shelvr.save.pro.TrialReminders
import app.shelvr.save.push.PushController
import dev.convex.android.ConvexClientWithAuth
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class ShelvrApplication : Application() {
    lateinit var backend: Backend
        private set
    lateinit var client: ConvexClientWithAuth<String>
        private set
    lateinit var push: PushController
        private set
    val onboarding by lazy { OnboardingStore(this) }

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onCreate() {
        super.onCreate()
        AppearanceSetting.load(this)
        if (BuildConfig.DEBUG) {
            StrictMode.setThreadPolicy(StrictMode.ThreadPolicy.Builder().detectDiskReads().detectDiskWrites().penaltyLog().build())
        }
        val environment = AppEnvironment.fromBuild(BuildConfig.SHELVR_VARIANT, BuildConfig.CONVEX_URL)
        val session = AuthSession(
            transport = ConvexHttpAuthTransport(environment.convexUrl),
            vault = SecretTokenVault(KeystoreSecretStore(this, "tokens")),
            signOutMarker = SignOutMarker(File(applicationInfo.dataDir, "no_backup/pending-sign-out")),
        )
        client = ConvexClientWithAuth(environment.convexUrl.toString(), SessionAuthProvider(session))
        val oauth = OAuthFlow(session, environment.oauthRedirect, KeystoreSecretStore(this, "oauth"))
        backend = Backend(environment, session, oauth, AndroidConvexConnection(client, this), scope)
        TrialReminders.watch(this, backend.state, scope)
        push = PushController(this, environment, backend, session, scope)
        Analytics.start(this, BuildConfig.POSTHOG_PROJECT_TOKEN, BuildConfig.POSTHOG_HOST, BuildConfig.SHELVR_VARIANT)
        scope.launch {
            backend.state.collect { state ->
                when (state) {
                    is Backend.State.SignedIn -> Analytics.identify(state.userId, authenticated = true)
                    Backend.State.SignedOut -> Analytics.identify(null, authenticated = false)
                    Backend.State.Offline -> Analytics.restoredOffline(session.storedToken()?.let(AuthTokens::ownerId))
                    Backend.State.Starting -> Unit
                }
            }
        }
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(
            object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    scope.launch { if (backend.state.value == Backend.State.Offline) backend.start() }
                }
            },
        )
        ProcessLifecycleOwner.get().lifecycle.addObserver(
            object : DefaultLifecycleObserver {
                override fun onStart(owner: LifecycleOwner) {
                    scope.launch { backend.start() }
                }
            },
        )
    }
}
