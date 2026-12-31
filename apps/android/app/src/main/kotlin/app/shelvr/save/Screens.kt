package app.shelvr.save

import android.net.ConnectivityManager
import android.net.Network
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import app.shelvr.kit.onboarding.WelcomeHandoff
import app.shelvr.kit.onboarding.WelcomePurpose
import app.shelvr.save.onboarding.OnboardingFlow
import app.shelvr.save.onboarding.OnboardingGate
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.Backend
import app.shelvr.kit.city.PlanLink
import app.shelvr.kit.links.AppLink
import app.shelvr.save.passport.FriendPassportScreen
import app.shelvr.save.social.JoinListScreen
import app.shelvr.save.social.SocialRoute
import app.shelvr.save.pro.ProSection
import app.shelvr.save.pro.activityPro
import app.shelvr.save.saving.ShareInboxReceiver
import app.shelvr.save.shell.ShellViewModel
import app.shelvr.save.shell.SignedInShell
import dev.convex.android.WebSocketState

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ShelvrRoot(session: SessionViewModel, shell: ShellViewModel, openBrowser: (String) -> Boolean) {
    val state by session.state.collectAsStateWithLifecycle()
    val pending by shell.pending.collectAsStateWithLifecycle()
    val offline by session.offline.collectAsStateWithLifecycle()
    LaunchedEffect(state, pending) {
        when (val current = state) {
            Backend.State.SignedOut -> shell.signedOut()
            is Backend.State.SignedIn -> {
                shell.claim(current.userId)
                if (pending != null) shell.takePending()
            }
            else -> Unit
        }
    }
    Surface(
        modifier = Modifier.fillMaxSize().semantics { testTagsAsResourceId = true },
        color = MaterialTheme.colorScheme.background,
    ) {
        Column {
            if (offline) OfflineStrip()
            AnimatedContent(
                targetState = state,
                modifier = Modifier.weight(1f).consumeWindowInsets(if (offline) topInsets else WindowInsets(0)),
                contentKey = { it.screen },
                label = "session",
            ) { current ->
                when (current) {
                    Backend.State.Starting -> Starting()
                    Backend.State.SignedOut -> SignedOut(session, shell, openBrowser)
                    is Backend.State.SignedIn -> OnboardingGate(current.userId) {
                        SignedInShell(session, shell, current.userId) { openBrowser(it) }
                    }
                    Backend.State.Offline -> Offline(session)
                }
            }
        }
        ShareInboxReceiver()
    }
}

private val topInsets: WindowInsets
    @Composable get() = WindowInsets.safeDrawing.only(WindowInsetsSides.Top)

@Composable
private fun OfflineStrip() {
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, modifier = Modifier.fillMaxWidth()) {
        Text(
            stringResource(R.string.errors_offline),
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .windowInsetsPadding(topInsets)
                .padding(horizontal = 16.dp, vertical = 6.dp)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("offline_strip"),
        )
    }
}

private val Backend.State.screen: String
    get() = when (this) {
        Backend.State.Starting -> "starting"
        Backend.State.SignedOut -> "signed-out"
        is Backend.State.SignedIn -> "signed-in"
        Backend.State.Offline -> "offline"
    }

@Composable
private fun SignedOut(session: SessionViewModel, shell: ShellViewModel, openBrowser: (String) -> Boolean) {
    val pending by shell.pending.collectAsStateWithLifecycle()
    var skipped by rememberSaveable { mutableStateOf<Int?>(null) }
    var purpose by rememberSaveable { mutableStateOf<WelcomePurpose?>(null) }
    val waiting = pending?.takeIf { it.order != skipped }
    val signIn = { skipped = shell.pending.value?.order }
    val dismiss = { shell.dropLink() }
    val invite = waiting?.let { SocialRoute.from(it.link) }
    BackHandler(enabled = invite is SocialRoute.Join || invite is SocialRoute.Friend, onBack = dismiss)
    when (invite) {
        is SocialRoute.Join -> JoinListScreen(invite.token, back = dismiss, joined = {}, signIn = signIn)
        is SocialRoute.Friend -> FriendPassportScreen(invite.token, compareInitially = false, back = dismiss) {
            AppLink.parse("/passport-invite/${PlanLink.encode(invite.token)}?compare=1")?.let(shell::receive)
            signIn()
        }
        else -> if (skipped != null && pending?.order == skipped) {
            SignInScreen(session, openBrowser, purpose) { skipped = null }
        } else {
            SignedOutEntry(session, openBrowser, purpose) { purpose = it }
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
    val signingOut by session.signingOut.collectAsStateWithLifecycle()
    val connectivity = LocalContext.current.getSystemService(ConnectivityManager::class.java)
    LifecycleStartEffect(session, connectivity) {
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = session.reconnect()
        }
        val watching = runCatching { connectivity.registerDefaultNetworkCallback(callback) }.isSuccess
        onStopOrDispose { if (watching) connectivity.unregisterNetworkCallback(callback) }
    }
    FillingScroll("offline") {
        Spacer(Modifier.weight(1f))
        Text(
            stringResource(R.string.errors_offline),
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
        Button(
            onClick = session::reconnect,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("offline_retry"),
        ) { Text(stringResource(R.string.common_tryAgain)) }
        Spacer(Modifier.size(10.dp))
        OutlinedButton(
            onClick = session::signOut,
            enabled = !signingOut,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("offline_sign_out"),
        ) { Text(stringResource(R.string.account_signOut), color = MaterialTheme.colorScheme.onBackground) }
    }
}

@Composable
private fun SignedOutEntry(
    session: SessionViewModel,
    openBrowser: (String) -> Boolean,
    purpose: WelcomePurpose?,
    choose: (WelcomePurpose?) -> Unit,
) {
    val store = (LocalContext.current.applicationContext as ShelvrApplication).onboarding
    var finished by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(Unit) { finished = store.io { flag(WelcomeHandoff.FINISHED_KEY) } }
    when {
        finished == null -> Starting()
        finished == true -> SignInScreen(session, openBrowser, null, null)
        purpose != null -> SignInScreen(session, openBrowser, purpose) { choose(null) }
        else -> OnboardingFlow(account = null, onSignIn = choose)
    }
}

@Composable
private fun SignInScreen(session: SessionViewModel, openBrowser: (String) -> Boolean, welcome: WelcomePurpose?, back: (() -> Unit)?) {
    val busy by session.busy.collectAsStateWithLifecycle()
    val failed by session.failed.collectAsStateWithLifecycle()
    val dark = darkTheme()
    BackHandler(enabled = back != null) { back?.invoke() }
    FillingScroll("sign_in") {
        if (back != null) {
            IconButton(onClick = back, modifier = Modifier.testTag("sign_in_back")) {
                Icon(painterResource(R.drawable.ic_back), contentDescription = stringResource(R.string.common_back))
            }
        }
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
            stringResource(R.string.account_signInTitle),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.weight(1f))
        if (failed) {
            Text(
                stringResource(R.string.account_signInNotFinished),
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag("sign_in_failed"),
                textAlign = TextAlign.Center,
            )
        }
        Button(
            onClick = { session.signIn("apple", welcome, openBrowser) },
            enabled = !busy,
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = if (dark) Color.White else Color.Black,
                contentColor = if (dark) Color.Black else Color.White,
            ),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("sign_in_apple"),
        ) { Text(stringResource(R.string.account_apple), style = MaterialTheme.typography.titleMedium) }
        Spacer(Modifier.size(10.dp))
        OutlinedButton(
            onClick = { session.signIn("google", welcome, openBrowser) },
            enabled = !busy,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("sign_in_google"),
        ) {
            Text(
                stringResource(R.string.account_google),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
            )
        }
        if (session.allowsAnonymousSignIn) {
            TextButton(
                onClick = { session.signInAnonymously(welcome) },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("sign_in_anonymous"),
            ) {
                Text(stringResource(R.string.account_anonymous), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Box(Modifier.fillMaxWidth().heightIn(min = 24.dp), contentAlignment = Alignment.Center) {
            if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
        }
    }
}

@Composable
fun AccountDiagnostics(session: SessionViewModel, userId: String) {
    val live by session.liveAccount.collectAsStateWithLifecycle()
    val connection by session.connection.collectAsStateWithLifecycle()
    val client = (LocalContext.current.applicationContext as ShelvrApplication).client
    val stamps by produceState("", userId) {
        client.subscribe<List<CityStampRow>>("cityStamps:listCityStamps").collect { result ->
            value = result.getOrNull()?.map { it.city }?.sorted()?.joinToString(",").orEmpty()
        }
    }
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Detail(stringResource(R.string.account_label), userId, "account_id")
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Detail(stringResource(R.string.live_query_label), liveText(live.account), "live_query")
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Detail(stringResource(R.string.live_query_subscription_label), live.subscription.toString(), "live_query_subscription")
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Detail(
            stringResource(R.string.connection_label),
            stringResource(if (connection == WebSocketState.CONNECTED) R.string.connection_connected else R.string.connection_connecting),
            "connection",
        )
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Detail(stringResource(R.string.city_stamps_label), stamps, "city_stamps")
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

@Serializable
private data class CityStampRow(val city: String)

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
