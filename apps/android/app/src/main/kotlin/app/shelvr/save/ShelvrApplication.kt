package app.shelvr.save

import android.app.Application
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
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

class ShelvrApplication : Application() {
    lateinit var backend: Backend
        private set
    lateinit var client: ConvexClientWithAuth<String>
        private set

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onCreate() {
        super.onCreate()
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
            backend.status.combine(backend.userId) { status, userId -> status to userId }.collect { (status, userId) ->
                when (status) {
                    Backend.Status.SIGNED_IN -> Analytics.identify(userId, authenticated = true)
                    Backend.Status.SIGNED_OUT -> Analytics.identify(null, authenticated = false)
                    Backend.Status.OFFLINE -> Analytics.restoredOffline(vault.read()?.token?.let(AuthTokens::ownerId))
                    Backend.Status.STARTING -> Unit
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
