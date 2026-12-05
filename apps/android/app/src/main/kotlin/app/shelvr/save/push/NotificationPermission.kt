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
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

object NotificationPermission {
    private const val PREFERENCES = "shelvr-push"
    private const val ASKED = "notification-permission-asked"

    fun askWhenSignedIn(activity: ComponentActivity) {
        val app = activity.application as ShelvrApplication
        val preferences = activity.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        val request = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) app.push.retryEnrollment() else app.push.refresh()
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !app.push.configured) return
        val permission = Manifest.permission.POST_NOTIFICATIONS
        activity.lifecycleScope.launch {
            app.backend.state.first { it is Backend.State.SignedIn }
            val needed = activity.withStarted {
                !preferences.getBoolean(ASKED, false) &&
                    ContextCompat.checkSelfPermission(activity, permission) != PackageManager.PERMISSION_GRANTED
            }
            if (needed && preferences.edit().putBoolean(ASKED, true).commit()) {
                request.launch(permission)
            }
        }
    }
}
