package app.shelvr.save.pro

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import androidx.core.net.toUri
import app.shelvr.kit.Backend
import app.shelvr.kit.links.PushNotificationOpen
import app.shelvr.save.MainActivity
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.Analytics

class TrialReminderOpenActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val extras = intent.extras
        val open = extras?.let { PushNotificationOpen.from(it.keySet().associateWith(it::getString)) }
        if (savedInstanceState == null && open != null) {
            val account = ((application as ShelvrApplication).backend.state.value as? Backend.State.SignedIn)?.userId
            if (account != null) Analytics.notificationOpened(open.properties, account)
            startActivity(
                Intent(this, MainActivity::class.java)
                    .setAction(Intent.ACTION_VIEW)
                    .setData(open.link.route.toUri())
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            )
        }
        finish()
    }
}
