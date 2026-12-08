package app.shelvr.save.push

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.withStarted
import app.shelvr.kit.Backend
import app.shelvr.kit.push.NotificationAccess
import app.shelvr.kit.push.PermissionHistory
import app.shelvr.kit.push.PermissionRequest
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.onboarding.OnboardingStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

object NotificationPermission {
    private const val PREFERENCES = "shelvr-push"
    private const val ASKED = "notification-permission-asked"
    private const val PERMANENTLY_DENIED = "notification-permanently-denied"
    private val historyLock = Mutex()
    private var pending: PermissionRequest? = null

    fun granted(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun enabled(context: Context): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    suspend fun undecided(context: Context): Boolean =
        !granted(context) && !decidedInOnboarding(context) && withContext(Dispatchers.IO) { !preferences(context).getBoolean(ASKED, false) }

    private suspend fun decidedInOnboarding(context: Context): Boolean =
        (context.applicationContext as ShelvrApplication).onboarding.io { flag(OnboardingStore.NOTIFICATIONS_DECIDED) }

    suspend fun access(activity: Activity): NotificationAccess =
        NotificationAccess.of(
            enabled = enabled(activity),
            runtimePermission = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU,
            granted = granted(activity),
            rationale = rationale(activity),
            history = record(activity) { it },
        )

    @Composable
    fun rememberRequest(onResult: suspend (granted: Boolean) -> Unit): () -> Unit {
        val activity = LocalActivity.current
        val scope = rememberCoroutineScope()
        val result by rememberUpdatedState(onResult)
        val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            scope.launch {
                activity?.let { answered(it, granted) }
                result(granted)
            }
        }
        return remember(launcher, activity) {
            {
                activity?.let { starting(it) }
                launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun starting(activity: Activity) {
        pending = PermissionRequest(rationale(activity), SystemClock.elapsedRealtime())
    }

    private suspend fun answered(activity: Activity, granted: Boolean) {
        val request = pending.also { pending = null }
        val rationaleAfter = rationale(activity)
        val now = SystemClock.elapsedRealtime()
        record(activity) { it.answered(granted, request, rationaleAfter, now) }
    }

    private fun rationale(activity: Activity): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.POST_NOTIFICATIONS)

    private suspend fun record(context: Context, change: (PermissionHistory) -> PermissionHistory): PermissionHistory =
        withContext(NonCancellable) {
            historyLock.withLock {
                withContext(Dispatchers.IO) {
                    val stored = preferences(context)
                    val before = PermissionHistory(stored.getBoolean(PERMANENTLY_DENIED, false))
                    change(before).also { after ->
                        if (after != before) {
                            stored.edit().putBoolean(PERMANENTLY_DENIED, after.permanentlyDenied).commit()
                        }
                    }
                }
            }
        }

    suspend fun markAsked(context: Context) {
        withContext(NonCancellable) {
            withContext(Dispatchers.IO) { preferences(context).edit().putBoolean(ASKED, true).commit() }
        }
    }

    private fun showingShell(state: Backend.State, shown: String?): Boolean = state is Backend.State.SignedIn && state.userId == shown

    private fun preferences(context: Context) = context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    fun askWhenSignedIn(activity: ComponentActivity) {
        val app = activity.application as ShelvrApplication
        val request = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) app.push.retryEnrollment() else app.push.refresh()
            activity.lifecycleScope.launch { answered(activity, granted) }
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !app.push.configured) return
        val permission = Manifest.permission.POST_NOTIFICATIONS
        activity.lifecycleScope.launch {
            while (true) {
                combine(app.backend.state, app.onboarding.shellAccount) { state, shown -> showingShell(state, shown) }.first { it }
                if (decidedInOnboarding(app)) return@launch
                val preferences = withContext(Dispatchers.IO) {
                    app.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).takeUnless { it.getBoolean(ASKED, false) }
                } ?: return@launch
                val launched = activity.withStarted {
                    when {
                        !showingShell(app.backend.state.value, app.onboarding.shellAccount.value) -> null
                        ContextCompat.checkSelfPermission(activity, permission) == PackageManager.PERMISSION_GRANTED -> false
                        else -> true.also {
                            starting(activity)
                            request.launch(permission)
                        }
                    }
                }
                if (launched == true) withContext(NonCancellable + Dispatchers.IO) { preferences.edit().putBoolean(ASKED, true).commit() }
                if (launched != null) return@launch
            }
        }
    }
}
