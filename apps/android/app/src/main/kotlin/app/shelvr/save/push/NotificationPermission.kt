package app.shelvr.save.push

import android.Manifest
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
    private var asked = false

    fun askWhenSignedIn(activity: ComponentActivity) {
        val app = activity.application as ShelvrApplication
        val request = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { app.push.refresh() }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !app.push.configured) return
        val permission = Manifest.permission.POST_NOTIFICATIONS
        activity.lifecycleScope.launch {
            app.backend.status.first { it == Backend.Status.SIGNED_IN }
            val needed = activity.withStarted {
                !asked && ContextCompat.checkSelfPermission(activity, permission) != PackageManager.PERMISSION_GRANTED
            }
            if (needed) {
                asked = true
                request.launch(permission)
            }
        }
    }
}
