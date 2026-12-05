package app.shelvr.save

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.Backend
import dev.convex.android.WebSocketState

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ShelvrRoot(session: SessionViewModel, openBrowser: (String) -> Boolean) {
    val state by session.state.collectAsStateWithLifecycle()
    Surface(
        modifier = Modifier.fillMaxSize().semantics { testTagsAsResourceId = true },
        color = MaterialTheme.colorScheme.background,
    ) {
        AnimatedContent(targetState = state, contentKey = { it::class }, label = "session") { current ->
            when (current) {
                Backend.State.Starting -> Starting()
                Backend.State.SignedOut -> SignInScreen(session, openBrowser)
                is Backend.State.SignedIn -> SignedInScreen(session, current.userId)
                Backend.State.Offline -> Offline(session)
            }
        }
    }
}

@Composable
private fun Starting() {
    Box(Modifier.fillMaxSize().testTag("starting"), contentAlignment = Alignment.Center) {
        CircularProgressIndicator()
    }
}

@Composable
private fun Offline(session: SessionViewModel) {
    val busy by session.busy.collectAsStateWithLifecycle()
    FillingScroll("offline") {
        Spacer(Modifier.weight(1f))
        Text(
            stringResource(R.string.offline_title),
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.fillMaxWidth(),
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.size(12.dp))
        Text(
            stringResource(R.string.offline_body),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.fillMaxWidth(),
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.weight(1f))
        OutlinedButton(
            onClick = session::signOut,
            enabled = !busy,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("offline_sign_out"),
        ) { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.onBackground) }
    }
}

@Composable
private fun SignInScreen(session: SessionViewModel, openBrowser: (String) -> Boolean) {
    val busy by session.busy.collectAsStateWithLifecycle()
    val failed by session.failed.collectAsStateWithLifecycle()
    val dark = isSystemInDarkTheme()
    FillingScroll("sign_in") {
        Spacer(Modifier.weight(1f))
        Text(
            stringResource(R.string.wordmark),
            fontFamily = FontFamily.Serif,
            fontSize = 32.sp,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(Modifier.size(8.dp))
        Text(
            stringResource(R.string.tagline),
            fontFamily = FontFamily.Serif,
            fontSize = 30.sp,
            lineHeight = 36.sp,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.size(16.dp))
        Text(
            stringResource(R.string.sign_in_title),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.weight(1f))
        if (failed) {
            Text(
                stringResource(R.string.sign_in_not_finished),
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag("sign_in_failed"),
                textAlign = TextAlign.Center,
            )
        }
        Button(
            onClick = { session.signIn("apple", openBrowser) },
            enabled = !busy,
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = if (dark) Color.White else Color.Black,
                contentColor = if (dark) Color.Black else Color.White,
            ),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("sign_in_apple"),
        ) { Text(stringResource(R.string.continue_with_apple), style = MaterialTheme.typography.titleMedium) }
        Spacer(Modifier.size(10.dp))
        OutlinedButton(
            onClick = { session.signIn("google", openBrowser) },
            enabled = !busy,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("sign_in_google"),
        ) {
            Text(
                stringResource(R.string.continue_with_google),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
            )
        }
        if (session.allowsAnonymousSignIn) {
            TextButton(
                onClick = session::signInAnonymously,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("sign_in_anonymous"),
            ) {
                Text(stringResource(R.string.continue_without_account), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Box(Modifier.fillMaxWidth().heightIn(min = 24.dp), contentAlignment = Alignment.Center) {
            if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
        }
    }
}

@Composable
private fun SignedInScreen(session: SessionViewModel, userId: String) {
    val live by session.liveAccount.collectAsStateWithLifecycle()
    val connection by session.connection.collectAsStateWithLifecycle()
    val busy by session.busy.collectAsStateWithLifecycle()
    val push by session.push.collectAsStateWithLifecycle()
    val askForNotifications = rememberNotificationRequest(session)
    FillingScroll("signed_in") {
        Spacer(Modifier.weight(1f))
        Text(
            stringResource(R.string.signed_in_title),
            fontFamily = FontFamily.Serif,
            fontSize = 32.sp,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(Modifier.size(8.dp))
        Text(
            stringResource(R.string.signed_in_body),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.size(24.dp))
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Detail(stringResource(R.string.account_label), userId, "account_id")
            HorizontalDivider(color = MaterialTheme.colorScheme.outline)
            Detail(stringResource(R.string.live_query_label), liveText(live.account), "live_query")
            HorizontalDivider(color = MaterialTheme.colorScheme.outline)
            Detail(stringResource(R.string.live_query_subscription_label), live.subscription.toString(), "live_query_subscription")
            HorizontalDivider(color = MaterialTheme.colorScheme.outline)
            Detail(
                stringResource(R.string.connection_label),
                stringResource(if (connection == WebSocketState.CONNECTED) R.string.connection_connected else R.string.connection_connecting),
                "connection",
            )
            HorizontalDivider(color = MaterialTheme.colorScheme.outline)
            Detail(stringResource(R.string.push_label), pushText(push), "push")
        }
        Spacer(Modifier.weight(1f))
        if (push == PushController.Status.NeedsPermission) {
            Button(
                onClick = askForNotifications,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("push_allow"),
            ) { Text(stringResource(R.string.push_allow)) }
            Spacer(Modifier.size(12.dp))
        }
        OutlinedButton(
            onClick = session::signOut,
            enabled = !busy,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("sign_out"),
        ) { Text(stringResource(R.string.sign_out), color = MaterialTheme.colorScheme.onBackground) }
    }
}

@Composable
private fun FillingScroll(tag: String, content: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding()) {
        Column(
            Modifier.fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .heightIn(min = maxHeight)
                .padding(horizontal = 24.dp, vertical = 16.dp)
                .testTag(tag),
            content = content,
        )
    }
}

@Composable
private fun liveText(live: LiveAccount): String = when (live) {
    LiveAccount.Waiting -> stringResource(R.string.live_query_waiting)
    is LiveAccount.Matches -> stringResource(R.string.live_query_signed_in)
    LiveAccount.Unauthenticated -> stringResource(R.string.live_query_unauthenticated)
    is LiveAccount.Other -> stringResource(R.string.live_query_other_account)
    is LiveAccount.Error -> live.message
}

@Composable
private fun rememberNotificationRequest(session: SessionViewModel): () -> Unit {
    val activity = LocalActivity.current
    val openSettings = {
        activity?.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName),
        )
    }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        session.notificationPermissionAnswered()
        val blocked = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            activity?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == false
        if (!granted && blocked) openSettings()
    }
    return {
        val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || activity?.let {
            ContextCompat.checkSelfPermission(it, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } == true
        if (granted) openSettings() else launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}

@Composable
private fun pushText(status: PushController.Status): String = stringResource(
    when (status) {
        PushController.Status.NotConfigured -> R.string.push_not_configured
        PushController.Status.SignedOut, PushController.Status.NeedsPermission -> R.string.push_needs_permission
        PushController.Status.Registering -> R.string.push_registering
        PushController.Status.Registered -> R.string.push_registered
        PushController.Status.Failed -> R.string.push_failed
    },
)

@Composable
private fun Detail(label: String, value: String, tag: String) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.size(16.dp))
        Text(value, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.End, modifier = Modifier.testTag(tag))
    }
}
