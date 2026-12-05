package app.shelvr.save.push

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.withStarted
import app.shelvr.kit.Backend
import app.shelvr.save.ShelvrApplication
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

object NotificationPermission {
    private const val PREFERENCES = "shelvr-push"
    private const val ASKED = "notification-permission-asked"

    fun askWhenSignedIn(activity: ComponentActivity) {
        val app = activity.application as ShelvrApplication
        val request = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) app.push.retryEnrollment() else app.push.refresh()
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !app.push.configured) return
        val permission = Manifest.permission.POST_NOTIFICATIONS
        activity.lifecycleScope.launch {
            while (true) {
                app.backend.state.first { it is Backend.State.SignedIn }
                val preferences = withContext(Dispatchers.IO) {
                    app.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).takeUnless { it.getBoolean(ASKED, false) }
                } ?: return@launch
                val launched = activity.withStarted {
                    when {
                        app.backend.state.value !is Backend.State.SignedIn -> null
                        ContextCompat.checkSelfPermission(activity, permission) == PackageManager.PERMISSION_GRANTED -> false
                        else -> true.also { request.launch(permission) }
                    }
                }
                if (launched == true) withContext(NonCancellable + Dispatchers.IO) { preferences.edit().putBoolean(ASKED, true).commit() }
                if (launched != null) return@launch
                app.backend.state.first { it !is Backend.State.SignedIn }
            }
        }
    }
}
