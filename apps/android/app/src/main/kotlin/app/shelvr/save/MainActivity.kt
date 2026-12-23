package app.shelvr.save

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.core.net.toUri
import app.shelvr.kit.links.AppLink
import app.shelvr.kit.links.PushNotificationOpen
import app.shelvr.save.platform.Analytics
import app.shelvr.save.push.NotificationPermission
import app.shelvr.save.shell.ShellViewModel

class MainActivity : ComponentActivity() {
    private val session: SessionViewModel by viewModels()
    private val shell: ShellViewModel by viewModels()
    private val push get() = (application as ShelvrApplication).push
    private var launching by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        launching = savedInstanceState == null && intent?.action == Intent.ACTION_MAIN &&
            intent?.hasCategory(Intent.CATEGORY_LAUNCHER) == true
        shell.resumePushChecks(Analytics::notificationOpened, push::accountSentTo)
        if (savedInstanceState == null) consume(intent)
        NotificationPermission.askWhenSignedIn(this)
        setContent {
            ShelvrTheme {
                Box {
                    Box(if (launching) Modifier.clearAndSetSemantics { } else Modifier) {
                        ShelvrRoot(session, shell, openBrowser = ::openBrowser)
                    }
                    if (launching) AlpineLaunch { launching = false }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        launching = false
        consume(intent)
    }

    override fun onResume() {
        super.onResume()
        session.browserReturned()
    }

    private fun consume(intent: Intent?) {
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val link = intent.takeIf { it.action == Intent.ACTION_VIEW }?.dataString
        val handled = when {
            link != null -> session.handleLink(link) || AppLink.parse(link)?.also(shell::receive) != null
            else -> pushOpen(intent)?.also { open ->
                shell.receivePush(open.link, open.registrationId, open.properties, Analytics::notificationOpened, push::accountSentTo)
            } != null
        }
        if (handled) setIntent(Intent(this, MainActivity::class.java))
    }

    private fun pushOpen(intent: Intent): PushNotificationOpen? {
        val extras = intent.extras ?: return null
        if (!extras.containsKey("url") && !extras.containsKey("body")) return null
        return PushNotificationOpen.from(extras.keySet().associateWith { extras.getString(it) })
    }

    private fun openBrowser(url: String): Boolean = try {
        CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, url.toUri())
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}
