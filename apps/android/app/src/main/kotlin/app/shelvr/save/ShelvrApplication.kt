package app.shelvr.save

import android.app.Application
import android.os.StrictMode
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import app.shelvr.kit.AppEnvironment
import app.shelvr.kit.Backend
import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.ConvexHttpAuthTransport
import app.shelvr.kit.auth.OAuthFlow
import app.shelvr.kit.auth.SecretTokenVault
import app.shelvr.kit.auth.SignOutMarker
import app.shelvr.kit.push.HttpExpoPushTokenExchange
import app.shelvr.kit.push.PushInstallation
import app.shelvr.kit.push.PushRegistration
import dev.convex.android.ConvexClientWithAuth
import java.io.File
import java.util.Locale
import java.util.TimeZone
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

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onCreate() {
        super.onCreate()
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
        val registration = PushRegistration(
            appId = packageName,
            installation = PushInstallation(noBackupFilesDir),
            exchange = HttpExpoPushTokenExchange(),
            registrar = ConvexDeviceRegistrar(client),
            locale = { Locale.getDefault().language },
            timezone = { TimeZone.getDefault().id },
        )
        push = PushController(this, backend, registration, scope).also { it.start() }
        ProcessLifecycleOwner.get().lifecycle.addObserver(
            object : DefaultLifecycleObserver {
                override fun onStart(owner: LifecycleOwner) {
                    push.permissionChanged()
                    scope.launch { backend.start() }
                }
            },
        )
    }
}
