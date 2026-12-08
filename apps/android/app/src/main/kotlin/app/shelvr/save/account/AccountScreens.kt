package app.shelvr.save.account

import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.account.Appearance
import app.shelvr.kit.push.NotificationAccess
import app.shelvr.save.AccountDiagnostics
import app.shelvr.save.AppearanceSetting
import app.shelvr.save.BuildConfig
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.SessionViewModel
import app.shelvr.save.platform.Analytics
import app.shelvr.save.pro.ProAccount
import app.shelvr.save.pro.ProSection
import app.shelvr.save.pro.ProViewModel
import app.shelvr.save.pro.activityPro
import app.shelvr.save.push.NotificationPermission
import java.util.TimeZone
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

private const val SUPPORT = "mailto:ashish921998@zohomail.in?subject=Shelvr%20Support"
private const val TERMS = "https://tryshelvr.app/terms"
private const val PRIVACY = "https://tryshelvr.app/privacy"
private const val FEEDBACK_LIMIT = 1000
private val APPEARANCES = listOf(
    Appearance.SYSTEM to R.string.appearance_system,
    Appearance.LIGHT to R.string.appearance_light,
    Appearance.WARM_DARK to R.string.appearance_warmDark,
)

@Serializable
private data class ProfileUser(@SerialName("_id") val id: String, val email: String? = null)

@Serializable
private data class NotificationChoices(val weeklyShelfEnabled: Boolean, val remindersEnabled: Boolean)

@Serializable
private data class FeedbackReceipt(val deliveryState: String)

@Composable
fun AccountDestination(page: String?, session: SessionViewModel, account: String, open: (String) -> Unit, browse: (String) -> Unit) {
    val uri = LocalUriHandler.current
    val openUrl: (String) -> Unit = { url -> if (url.startsWith("mailto:")) runCatching { uri.openUri(url) } else browse(url) }
    when (page) {
        "settings" -> SettingsScreen(session, openUrl)
        "feedback" -> FeedbackScreen(openUrl)
        else -> ProfileScreen(session, account, open, openUrl)
    }
}

@Composable
private fun Page(tag: String, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp).testTag(tag),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

@Composable
private fun LinkRow(label: String, tag: String, onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(tag)) {
        Text(label, modifier = Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.onBackground)
    }
}

@Composable
private fun ProfileScreen(session: SessionViewModel, account: String, open: (String) -> Unit, openUrl: (String) -> Unit) {
    val client = (LocalContext.current.applicationContext as ShelvrApplication).client
    val signingOut by session.signingOut.collectAsStateWithLifecycle()
    val signOutFailed by session.signOutFailed.collectAsStateWithLifecycle()
    val signOutHeld by session.signOutHeld.collectAsStateWithLifecycle()
    val user by produceState<Result<ProfileUser?>?>(null, account) {
        client.subscribe<ProfileUser?>("users:getCurrentUser").collect { value = it }
    }
    Page("profile") {
        Text(
            user?.getOrNull()?.email ?: stringResource(R.string.account_signedIn),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.testTag("signed_in_user"),
        )
        ProSection(activityPro())
        HorizontalDivider()
        when {
            user?.getOrNull() != null -> LinkRow(stringResource(R.string.feedback_open), "open_feedback") { open("/profile/feedback") }
            user != null -> LinkRow(stringResource(R.string.support_contact), "contact_support") { openUrl(SUPPORT) }
        }
        LinkRow(stringResource(R.string.profile_settings), "open_settings") { open("/profile/settings") }
        HorizontalDivider()
        OutlinedButton(
            onClick = session::signOut,
            enabled = !signingOut && !signOutHeld,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("sign_out"),
        ) {
            Text(
                stringResource(if (signingOut) R.string.account_signingOut else R.string.account_signOut),
                color = MaterialTheme.colorScheme.onBackground,
            )
        }
        if (signOutFailed) {
            Text(stringResource(R.string.account_signOutFailed), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("sign_out_failed"))
        }
        if (BuildConfig.DEBUG) AccountDiagnostics(session, account)
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun SettingsScreen(session: SessionViewModel, openUrl: (String) -> Unit) {
    val context = LocalContext.current
    val push = (context.applicationContext as ShelvrApplication).push
    val deleting by session.deleting.collectAsStateWithLifecycle()
    val deleteFailed by session.deleteFailed.collectAsStateWithLifecycle()
    var confirming by rememberSaveable { mutableStateOf(false) }
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    var checks by remember { mutableIntStateOf(0) }
    val access = remember(lifecycle, checks) { NotificationPermission.access(context) }
    val asked by produceState(false, lifecycle, checks) { value = !NotificationPermission.undecided(context) }
    val previousAccount by push.previousAccountBlocked.collectAsStateWithLifecycle()
    Page("settings") {
        AppearancePicker()
        HorizontalDivider()
        ReminderToggles(activityPro(), access) { checks += 1 }
        if (previousAccount) {
            Text(
                stringResource(R.string.notifications_previousAccount),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("previous_account_notice"),
            )
        }
        if (access.offersSettings(asked)) {
            LinkRow(stringResource(R.string.permissions_openSettings), "open_notification_settings") {
                context.startActivity(
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
                )
            }
        }
        HorizontalDivider()
        LinkRow(stringResource(R.string.support_contact), "contact_support") { openUrl(SUPPORT) }
        LinkRow(stringResource(R.string.legal_terms), "open_terms") { openUrl(TERMS) }
        LinkRow(stringResource(R.string.legal_privacy), "open_privacy") { openUrl(PRIVACY) }
        HorizontalDivider()
        Button(
            onClick = { confirming = true },
            enabled = !deleting,
            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("delete_account"),
        ) { Text(stringResource(if (deleting) R.string.account_deleting else R.string.account_delete)) }
        if (deleteFailed) {
            Text(stringResource(R.string.account_deleteFailed), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("delete_failed"))
        }
    }
    if (confirming) {
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("delete_account_dialog"),
            onDismissRequest = { confirming = false },
            title = { Text(stringResource(R.string.account_deleteTitle)) },
            text = {
                Text(
                    listOf(
                        R.string.account_deleteIntro,
                        R.string.account_deleteItems,
                        R.string.account_deleteSpaces,
                        R.string.account_deleteUploads,
                        R.string.account_play_subscription_warning,
                    ).map { stringResource(it) }.joinToString("\n"),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirming = false
                        session.deleteAccount()
                    },
                    modifier = Modifier.testTag("delete_account_confirm"),
                ) { Text(stringResource(R.string.account_delete), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirming = false }, modifier = Modifier.testTag("delete_account_cancel")) {
                    Text(stringResource(R.string.common_cancel))
                }
            },
        )
    }
}

@Composable
private fun AppearancePicker() {
    val scope = rememberCoroutineScope()
    val chosen by AppearanceSetting.value.collectAsStateWithLifecycle()
    Text(stringResource(R.string.profile_appearance), style = MaterialTheme.typography.titleSmall)
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().testTag("appearance_picker")) {
        APPEARANCES.forEachIndexed { index, (appearance, label) ->
            SegmentedButton(
                selected = chosen == appearance,
                onClick = { scope.launch { AppearanceSetting.set(appearance) } },
                shape = SegmentedButtonDefaults.itemShape(index, APPEARANCES.size),
                modifier = Modifier.testTag("appearance_${appearance.key}"),
            ) { Text(stringResource(label), maxLines = 1) }
        }
    }
}

internal class ReminderSaving : ViewModel() {
    var busy by mutableStateOf(false)
    var message by mutableStateOf<Int?>(null)
}

@Composable
private fun ReminderToggles(pro: ProViewModel, access: NotificationAccess, recheck: () -> Unit) {
    val context = LocalContext.current
    val app = context.applicationContext as ShelvrApplication
    val scope = rememberCoroutineScope()
    val permitted = access == NotificationAccess.ALLOWED
    var attempt by remember { mutableIntStateOf(0) }
    val saving = viewModel<ReminderSaving>()
    val activity = LocalActivity.current
    DisposableEffect(saving) {
        onDispose { if (activity?.isChangingConfigurations != true) saving.message = null }
    }
    var pendingWeekly by rememberSaveable { mutableStateOf<Boolean?>(null) }
    var pendingUser by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingSession by rememberSaveable { mutableStateOf<Long?>(null) }
    var choices by remember { mutableStateOf<NotificationChoices?>(null) }
    var readFailed by remember { mutableStateOf(false) }
    LaunchedEffect(attempt) {
        readFailed = false
        app.client.subscribe<NotificationChoices>("notifications:getPreferences").collect { result ->
            result.onSuccess { choices = it }.onFailure { if (it !is CancellationException) readFailed = true }
        }
    }

    fun disabled(weekly: Boolean) = if (weekly) R.string.notifications_disabledBody else R.string.notifications_remindersDisabledBody

    fun save(enabled: Boolean, weekly: Boolean, owner: ProAccount) {
        saving.busy = true
        saving.viewModelScope.launch {
            try {
                if (!pro.isCurrent(owner)) return@launch
                val timezone = TimeZone.getDefault().id
                if (weekly) {
                    app.client.mutation<JsonElement?>("notifications:setPreferences", mapOf("weeklyShelfEnabled" to enabled, "timezone" to timezone))
                } else {
                    app.client.mutation<JsonElement?>("notifications:setSaveReminders", mapOf("enabled" to enabled, "timezone" to timezone))
                }
                if (!enabled) Analytics.capture("notification_disabled", mapOf("notification_kind" to if (weekly) "weekly_shelf" else "save_reminders"))
                val saved = app.client.subscribe<NotificationChoices>("notifications:getPreferences").first().getOrThrow()
                if (!pro.isCurrent(owner)) return@launch
                choices = saved
                if ((if (weekly) saved.weeklyShelfEnabled else saved.remindersEnabled) != enabled) saving.message = R.string.errors_retrySoon
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (pro.isCurrent(owner)) saving.message = R.string.errors_retrySoon
            } finally {
                saving.busy = false
            }
        }
    }

    val request = NotificationPermission.rememberRequest { granted ->
        Analytics.capture("notification_permission_result", mapOf("outcome" to if (granted) "granted" else "denied"))
        if (granted) app.push.retryEnrollment() else app.push.refresh()
        recheck()
        val weekly = pendingWeekly ?: return@rememberRequest
        val owner = ProAccount(pendingUser ?: return@rememberRequest, pendingSession ?: return@rememberRequest)
        pendingWeekly = null
        pendingUser = null
        pendingSession = null
        when {
            !granted -> saving.message = disabled(weekly)
            pro.isCurrent(owner) -> save(true, weekly, owner)
        }
    }

    fun set(enabled: Boolean, weekly: Boolean) {
        if (saving.busy || pendingWeekly != null) return
        val owner = pro.liveAccount() ?: return
        saving.message = null
        if (!enabled || permitted) return save(enabled, weekly, owner)
        if (access != NotificationAccess.REQUESTABLE || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            saving.message = disabled(weekly)
            return
        }
        pendingWeekly = weekly
        pendingUser = owner.userId
        pendingSession = owner.session
        request()
        scope.launch {
            NotificationPermission.markAsked(context)
            recheck()
        }
    }

    choices?.let { current ->
        Toggle(stringResource(R.string.notifications_toggleLabel), permitted && current.weeklyShelfEnabled, !saving.busy && pendingWeekly == null, "weekly_toggle") {
            set(it, weekly = true)
        }
        Toggle(stringResource(R.string.notifications_remindersToggle), permitted && current.remindersEnabled, !saving.busy && pendingWeekly == null, "reminders_toggle") {
            set(it, weekly = false)
        }
    }
    if (readFailed) {
        Text(stringResource(R.string.errors_retrySoon), style = MaterialTheme.typography.bodySmall)
        TextButton(onClick = { attempt += 1 }) { Text(stringResource(R.string.common_retry)) }
    }
    saving.message?.let { Text(stringResource(it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
}

@Composable
private fun Toggle(label: String, checked: Boolean, enabled: Boolean, tag: String, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onChange, enabled = enabled, modifier = Modifier.testTag(tag))
    }
}

@Composable
private fun FeedbackScreen(openUrl: (String) -> Unit) {
    val pro = activityPro()
    val scope = rememberCoroutineScope()
    var message by rememberSaveable { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var sent by rememberSaveable { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { Analytics.capture("feedback_opened", mapOf("surface" to "profile")) }

    fun submit() {
        val owner = pro.liveAccount() ?: return
        if (sending) return
        val content = message.trim()
        sending = true
        failed = false
        scope.launch {
            try {
                val receipt = pro.client.mutation<FeedbackReceipt>(
                    "feedback:submitFeedback",
                    mapOf(
                        "message" to content,
                        "platform" to "android",
                        "surface" to "profile",
                        "buildVariant" to BuildConfig.SHELVR_VARIANT,
                        "appVersion" to BuildConfig.VERSION_NAME,
                    ),
                )
                if (!pro.isCurrent(owner)) return@launch
                Analytics.capture("feedback_submitted", mapOf("surface" to "profile", "char_count" to content.length, "delivery" to receipt.deliveryState))
                sent = true
                message = ""
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (pro.isCurrent(owner)) failed = true
            } finally {
                sending = false
            }
        }
    }

    Page("feedback") {
        if (sent) {
            Text(stringResource(R.string.feedback_thanks), modifier = Modifier.testTag("feedback_thanks"))
            return@Page
        }
        Text(stringResource(R.string.feedback_prompt), fontWeight = FontWeight.Bold)
        OutlinedTextField(
            value = message,
            onValueChange = { message = it },
            enabled = !sending,
            placeholder = { Text(stringResource(R.string.feedback_placeholder)) },
            label = { Text(stringResource(R.string.feedback_messageLabel)) },
            minLines = 4,
            maxLines = 10,
            modifier = Modifier.fillMaxWidth().testTag("feedback_message"),
        )
        Text(stringResource(R.string.feedback_replyNotice), style = MaterialTheme.typography.bodySmall)
        Text("${message.length} / $FEEDBACK_LIMIT", style = MaterialTheme.typography.bodySmall)
        Button(
            onClick = ::submit,
            enabled = !sending && message.isNotBlank() && message.length <= FEEDBACK_LIMIT,
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("feedback_send"),
        ) { Text(stringResource(if (sending) R.string.feedback_sending else R.string.feedback_send)) }
        if (failed) {
            Text(stringResource(R.string.feedback_sendFailedContact))
            LinkRow(stringResource(R.string.support_contact), "contact_support") { openUrl(SUPPORT) }
        }
    }
}
