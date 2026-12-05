package app.shelvr.save

import android.app.Application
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
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.Notifications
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

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onCreate() {
        super.onCreate()
        if (BuildConfig.DEBUG) {
            StrictMode.setThreadPolicy(StrictMode.ThreadPolicy.Builder().detectDiskReads().detectDiskWrites().penaltyLog().build())
        }
        val environment = AppEnvironment.fromBuild(BuildConfig.SHELVR_VARIANT, BuildConfig.CONVEX_URL)
        val vault = SecretTokenVault(KeystoreSecretStore(this, "tokens"))
        val session = AuthSession(
            transport = ConvexHttpAuthTransport(environment.convexUrl),
            vault = vault,
            signOutMarker = SignOutMarker(File(noBackupFilesDir, "pending-sign-out")),
        )
        client = ConvexClientWithAuth(environment.convexUrl.toString(), SessionAuthProvider(session))
        val oauth = OAuthFlow(session, environment.oauthRedirect, KeystoreSecretStore(this, "oauth"))
        backend = Backend(environment, session, oauth, AndroidConvexConnection(client, this), scope)
        Notifications.ensureChannels(this)
        Analytics.start(this, BuildConfig.POSTHOG_PROJECT_TOKEN, BuildConfig.POSTHOG_HOST, BuildConfig.SHELVR_VARIANT)
        scope.launch {
            backend.state.collect { state ->
                when (state) {
                    is Backend.State.SignedIn -> Analytics.identify(state.userId, authenticated = true)
                    Backend.State.SignedOut -> Analytics.identify(null, authenticated = false)
                    Backend.State.Offline -> Analytics.restoredOffline(vault.read()?.token?.let(AuthTokens::ownerId))
                    Backend.State.Starting -> Unit
                }
            }
        }
        ProcessLifecycleOwner.get().lifecycle.addObserver(
            object : DefaultLifecycleObserver {
                override fun onStart(owner: LifecycleOwner) {
                    scope.launch { backend.start() }
                }
            },
        )
    }
}
