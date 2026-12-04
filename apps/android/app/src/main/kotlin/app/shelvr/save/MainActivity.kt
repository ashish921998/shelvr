package app.shelvr.save

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.net.toUri
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.Notifications

class MainActivity : ComponentActivity() {
    private val session: SessionViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) consume(intent)
        setContent {
            ShelvrTheme {
                ShelvrRoot(session, openBrowser = ::openBrowser)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        consume(intent)
    }

    override fun onResume() {
        super.onResume()
        session.browserReturned()
    }

    private fun consume(intent: Intent?) {
        Notifications.opened(intent)?.let { opened ->
            Analytics.notificationOpened(opened.properties)
            session.handleLink(opened.deepLink(BuildConfig.APP_SCHEME))
            setIntent(Intent(this, MainActivity::class.java))
            return
        }
        val link = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.dataString ?: return
        if (session.handleLink(link)) setIntent(Intent(this, MainActivity::class.java))
    }

    private fun openBrowser(url: String): Boolean = try {
        CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, url.toUri())
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}
