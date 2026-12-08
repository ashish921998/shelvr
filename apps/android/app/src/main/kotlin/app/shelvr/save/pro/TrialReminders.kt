package app.shelvr.save.pro

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import app.shelvr.kit.Backend
import app.shelvr.kit.push.PushChannel
import app.shelvr.kit.pro.TrialNotification
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.copy
import app.shelvr.save.push.NotificationPermission
import app.shelvr.save.push.PushNotifications
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

object TrialReminders {
    private const val EXTRA_KIND = "kind"
    private const val EXTRA_OWNER = "owner"
    private const val EXTRA_AT = "at"
    private const val OWNER_KEY = "owner"
    private const val WINDOW_MILLIS = 10 * 60 * 1000L

    private fun store(context: Context) = context.getSharedPreferences("trial-reminders", Context.MODE_PRIVATE)

    private val lock = Any()

    @Volatile
    private var state: StateFlow<Backend.State>? = null

    fun watch(context: Context, state: StateFlow<Backend.State>, scope: CoroutineScope) {
        this.state = state
        scope.launch(Dispatchers.IO) {
            state.collect { seen ->
                synchronized(lock) {
                    val stored = store(context).getString(OWNER_KEY, null)
                    val live = (state.value as? Backend.State.SignedIn)?.userId
                    val clear = when {
                        seen == Backend.State.SignedOut -> live == null || stored != live
                        live != null -> stored != null && stored != live
                        else -> false
                    }
                    if (clear) write(context, null, emptyList())
                }
            }
        }
    }

    fun replace(context: Context, owner: String, notices: List<TrialNotification>) {
        synchronized(lock) {
            if (owner == (state?.value as? Backend.State.SignedIn)?.userId) write(context, owner, notices)
        }
    }

    private fun write(context: Context, owner: String?, notices: List<TrialNotification>) {
        val kept = notices.takeIf { owner != null }.orEmpty()
        val previous = store(context).getString(OWNER_KEY, null)
        store(context).edit().clear().apply {
            if (kept.isNotEmpty()) putString(OWNER_KEY, owner)
            for (notice in kept) putLong(notice.kind.id, notice.date.toEpochMilli())
        }.commit()
        if (kept.isEmpty() || previous != owner) {
            val manager = NotificationManagerCompat.from(context)
            for (kind in TrialNotification.Kind.entries) manager.cancel(kind.id, 0)
        }
        schedule(context, owner, kept)
    }

    suspend fun restore(context: Context, backend: Backend) = backend.withAccount { userId ->
        synchronized(lock) {
            val saved = store(context).all
            val owner = saved[OWNER_KEY] as? String
            when (TrialNotification.onRestart(userId, owner)) {
                TrialNotification.Stored.CLEAR -> write(context, null, emptyList())
                TrialNotification.Stored.RESCHEDULE -> {
                    val now = System.currentTimeMillis()
                    val notices = TrialNotification.Kind.entries.mapNotNull { kind ->
                        (saved[kind.id] as? Long)?.takeIf { it > now }?.let { TrialNotification(kind, Instant.ofEpochMilli(it)) }
                    }
                    schedule(context, owner, notices)
                }
                TrialNotification.Stored.KEEP, TrialNotification.Stored.POST -> Unit
            }
        }
    }

    suspend fun deliver(context: Context, intent: Intent, backend: Backend) {
        val kind = TrialNotification.Kind.entries.firstOrNull { it.id == intent.getStringExtra(EXTRA_KIND) } ?: return
        backend.withAccount { userId ->
            synchronized(lock) {
                val saved = store(context)
                val owner = saved.getString(OWNER_KEY, null)
                val current = saved.getLong(kind.id, -1L).let { it >= 0 && it == intent.getLongExtra(EXTRA_AT, -2L) }
                when (TrialNotification.onAlarm(userId, owner, intent.getStringExtra(EXTRA_OWNER), current)) {
                    TrialNotification.Stored.CLEAR -> write(context, null, emptyList())
                    TrialNotification.Stored.POST -> {
                        saved.edit().remove(kind.id).commit()
                        post(context, kind)
                    }
                    TrialNotification.Stored.KEEP, TrialNotification.Stored.RESCHEDULE -> Unit
                }
            }
        }
    }

    private fun schedule(context: Context, owner: String?, notices: List<TrialNotification>) {
        val alarms = context.getSystemService(AlarmManager::class.java)
        for (kind in TrialNotification.Kind.entries) alarms.cancel(alarm(context, kind, null, 0L))
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        PushNotifications.ensureChannels(context)
        for (notice in notices) {
            val at = notice.date.toEpochMilli()
            alarms.setWindow(AlarmManager.RTC_WAKEUP, at, WINDOW_MILLIS, alarm(context, notice.kind, owner, at))
        }
    }

    private fun alarm(context: Context, kind: TrialNotification.Kind, owner: String?, at: Long): PendingIntent = PendingIntent.getBroadcast(
        context,
        kind.ordinal,
        Intent(context, TrialReminderReceiver::class.java).putExtra(EXTRA_KIND, kind.id).putExtra(EXTRA_OWNER, owner).putExtra(EXTRA_AT, at),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun post(context: Context, kind: TrialNotification.Kind) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        PushNotifications.ensureChannels(context)
        val (title, body) = when (kind) {
            TrialNotification.Kind.ENDING ->
                context.copy(R.plurals.notifications_trialEndingTitle, 2) to
                    context.getString(R.string.notifications_trialEndingBody)
            TrialNotification.Kind.LAST_DAY ->
                context.getString(R.string.notifications_trialLastDayTitle) to context.getString(R.string.notifications_trialLastDayBody)
            TrialNotification.Kind.DAY_ONE ->
                context.getString(R.string.notifications_trialFirstDayTitle) to context.getString(R.string.notifications_trialFirstDayBody)
            TrialNotification.Kind.DAY_THREE ->
                context.getString(R.string.notifications_trialThirdDayTitle) to context.getString(R.string.notifications_trialThirdDayBody)
        }
        val open = Intent(context, TrialReminderOpenActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("url", kind.route)
            .putExtra("kind", kind.analyticsKind)
            .putExtra("notificationId", kind.id)
        val notification = NotificationCompat.Builder(context, PushChannel.TRIAL_REMINDER.id)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, kind.ordinal, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            .build()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        ) {
            NotificationManagerCompat.from(context).notify(kind.id, 0, notification)
        }
    }
}

class TrialReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as ShelvrApplication
        val pending = goAsync()
        app.scope.launch(Dispatchers.IO) {
            try {
                when (intent.action) {
                    Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> TrialReminders.restore(context, app.backend)
                    else -> TrialReminders.deliver(context, intent, app.backend)
                }
            } finally {
                pending.finish()
            }
        }
    }
}

@Serializable
private data class ReminderPreferences(val weeklyShelfEnabled: Boolean, val remindersEnabled: Boolean)

private const val PRIMER_OWED = "owed"
private const val PRIMER_ASKED = "asked"

private class PrimerStore(private val context: Context) {
    private fun store() = context.getSharedPreferences("trial-primer", Context.MODE_PRIVATE)

    suspend fun owe(owner: String) = withContext(Dispatchers.IO) {
        val key = "trial-primer-$owner"
        val primers = store()
        if (primers.getString(key, null) != PRIMER_ASKED) primers.edit().putString(key, PRIMER_OWED).commit()
    }

    suspend fun owed(owner: String): Boolean = withContext(Dispatchers.IO) { store().getString("trial-primer-$owner", null) == PRIMER_OWED }

    suspend fun ask(owner: String) = withContext(NonCancellable + Dispatchers.IO) { store().edit().putString("trial-primer-$owner", PRIMER_ASKED).commit() }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TrialReminderObserver(pro: ProViewModel, home: Boolean) {
    val context = LocalContext.current
    val account by pro.account.collectAsStateWithLifecycle()
    val access by pro.access.collectAsStateWithLifecycle()
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val active = lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    val nudges by produceState<Boolean?>(null, account) {
        value = null
        if (account == null) return@produceState
        pro.client.subscribe<ReminderPreferences>("notifications:getPreferences").collect { result ->
            result.getOrNull()?.let { value = it.remindersEnabled }
        }
    }
    val primers = remember { PrimerStore(context) }
    var mayAsk by remember { mutableStateOf(false) }
    var primer by remember { mutableStateOf<String?>(null) }
    var previous by remember { mutableStateOf<Pair<String?, String?>>(null to null) }
    var refreshes by remember { mutableStateOf(0) }
    val activity = LocalActivity.current
    var rationaleBefore by rememberSaveable { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        Pro.capture("trial_reminder_permission", mapOf("granted" to granted))
        val prompted = granted || rationaleBefore ||
            activity?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == true
        if (prompted) NotificationPermission.captureResult(granted)
        (context.applicationContext as ShelvrApplication).push.let { if (granted) it.retryEnrollment() else it.refresh() }
        refreshes += 1
    }
    val user = account?.userId
    val plan = access.plan?.takeIf { access.owner == user }

    LaunchedEffect(user, plan, nudges, active, refreshes) {
        val owner = user
        if (owner != null && TrialNotification.shouldArmPrimer(previous.first, previous.second, owner, plan?.status)) {
            primers.owe(owner)
        }
        previous = user to plan?.status
        if (plan == null || owner == null) return@LaunchedEffect
        val expires = plan.expiresAt
        if (plan.status != "trialing" || expires == null) {
            mayAsk = false
            primer = null
            withContext(Dispatchers.IO) { TrialReminders.replace(context, owner, emptyList()) }
            return@LaunchedEffect
        }
        if (!active) return@LaunchedEffect
        val notices = TrialNotification.schedule(Instant.ofEpochMilli(expires.toLong()), Instant.now(), nudges)
        mayAsk = notices.any { it.kind == TrialNotification.Kind.ENDING }
        withContext(Dispatchers.IO) { TrialReminders.replace(context, owner, notices) }
    }

    LaunchedEffect(home, mayAsk, active, user) {
        val owner = user ?: return@LaunchedEffect
        if (!home || !mayAsk || !active || primer != null) return@LaunchedEffect
        if (!primers.owed(owner)) return@LaunchedEffect
        val undecided = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        if (undecided) primer = owner else primers.ask(owner)
    }

    primer?.let { asked ->
        LaunchedEffect(asked) { primers.ask(asked) }
        AlertDialog(
            modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("trial_primer"),
            onDismissRequest = {
                primer = null
                Pro.capture("trial_reminder_primer", mapOf("outcome" to "declined"))
            },
            title = { Text(stringResource(R.string.notifications_trialPrimerTitle)) },
            text = { Text(stringResource(R.string.notifications_trialPrimerBody)) },
            confirmButton = {
                TextButton(onClick = {
                    primer = null
                    Pro.capture("trial_reminder_primer", mapOf("outcome" to "accepted"))
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        rationaleBefore = activity?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == true
                        permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                }) { Text(stringResource(R.string.notifications_trialPrimerAllow)) }
            },
            dismissButton = {
                TextButton(onClick = {
                    primer = null
                    Pro.capture("trial_reminder_primer", mapOf("outcome" to "declined"))
                }) { Text(stringResource(R.string.common_notNow)) }
            },
        )
    }
}
