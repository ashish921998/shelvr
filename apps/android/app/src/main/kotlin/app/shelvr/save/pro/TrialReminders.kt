package app.shelvr.save.pro

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import app.shelvr.kit.Backend
import app.shelvr.kit.pro.TrialNotification
import app.shelvr.save.MainActivity
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

object TrialReminders {
    const val CHANNEL_ID = "trial-reminder"
    private const val EXTRA_KIND = "kind"
    private const val EXTRA_OWNER = "owner"
    private const val OWNER_KEY = "owner"
    private const val WINDOW_MILLIS = 10 * 60 * 1000L

    private fun store(context: Context) = context.getSharedPreferences("trial-reminders", Context.MODE_PRIVATE)

    private val lock = Any()

    @Volatile
    private var state: StateFlow<Backend.State>? = null

    fun watch(context: Context, state: StateFlow<Backend.State>, scope: CoroutineScope) {
        this.state = state
        scope.launch(Dispatchers.IO) {
            state.collect { current ->
                synchronized(lock) {
                    val stored = store(context).getString(OWNER_KEY, null)
                    val clear = when (current) {
                        Backend.State.SignedOut -> true
                        is Backend.State.SignedIn -> stored != null && stored != current.userId
                        Backend.State.Starting, Backend.State.Offline -> false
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
        store(context).edit().clear().apply {
            if (kept.isNotEmpty()) putString(OWNER_KEY, owner)
            for (notice in kept) putLong(notice.kind.id, notice.date.toEpochMilli())
        }.commit()
        if (kept.isEmpty()) {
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
                when (TrialNotification.onAlarm(userId, owner, intent.getStringExtra(EXTRA_OWNER), saved.contains(kind.id))) {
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
        for (kind in TrialNotification.Kind.entries) alarms.cancel(alarm(context, kind, null))
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        ensureChannel(context)
        for (notice in notices) {
            alarms.setWindow(AlarmManager.RTC_WAKEUP, notice.date.toEpochMilli(), WINDOW_MILLIS, alarm(context, notice.kind, owner))
        }
    }

    private fun alarm(context: Context, kind: TrialNotification.Kind, owner: String?): PendingIntent = PendingIntent.getBroadcast(
        context,
        kind.ordinal,
        Intent(context, TrialReminderReceiver::class.java).putExtra(EXTRA_KIND, kind.id).putExtra(EXTRA_OWNER, owner),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, context.getString(R.string.billing_notifications_trial_channel), NotificationManager.IMPORTANCE_DEFAULT),
        )
    }

    private fun post(context: Context, kind: TrialNotification.Kind) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        ensureChannel(context)
        val (title, body) = when (kind) {
            TrialNotification.Kind.ENDING ->
                context.resources.getQuantityString(R.plurals.billing_notifications_trial_ending_title, 2, 2) to
                    context.getString(R.string.billing_notifications_trial_ending_body)
            TrialNotification.Kind.LAST_DAY ->
                context.getString(R.string.billing_notifications_trial_last_day_title) to context.getString(R.string.billing_notifications_trial_last_day_body)
            TrialNotification.Kind.DAY_ONE ->
                context.getString(R.string.billing_notifications_trial_first_day_title) to context.getString(R.string.billing_notifications_trial_first_day_body)
            TrialNotification.Kind.DAY_THREE ->
                context.getString(R.string.billing_notifications_trial_third_day_title) to context.getString(R.string.billing_notifications_trial_third_day_body)
        }
        val open = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("url", kind.route)
            .putExtra("kind", kind.analyticsKind)
            .putExtra("notificationId", kind.id)
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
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

    suspend fun claim(owner: String): Boolean = withContext(Dispatchers.IO) {
        val key = "trial-primer-$owner"
        val primers = store()
        primers.getString(key, null) == PRIMER_OWED && primers.edit().putString(key, PRIMER_ASKED).commit()
    }
}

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
    var primer by remember { mutableStateOf(false) }
    var previous by remember { mutableStateOf<Pair<String?, String?>>(null to null) }
    var refreshes by remember { mutableStateOf(0) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        Pro.capture("trial_reminder_permission", mapOf("granted" to granted))
        refreshes += 1
    }
    val plan = access.plan
    val user = account?.userId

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
            primer = false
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
        if (!home || !mayAsk || !active || primer) return@LaunchedEffect
        if (!primers.claim(owner)) return@LaunchedEffect
        val undecided = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        if (undecided) primer = true
    }

    if (primer) {
        AlertDialog(
            onDismissRequest = {
                primer = false
                Pro.capture("trial_reminder_primer", mapOf("outcome" to "declined"))
            },
            title = { Text(stringResource(R.string.billing_notifications_trial_primer_title)) },
            text = { Text(stringResource(R.string.billing_notifications_trial_primer_body)) },
            confirmButton = {
                TextButton(onClick = {
                    primer = false
                    Pro.capture("trial_reminder_primer", mapOf("outcome" to "accepted"))
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                }) { Text(stringResource(R.string.billing_notifications_trial_primer_allow)) }
            },
            dismissButton = {
                TextButton(onClick = {
                    primer = false
                    Pro.capture("trial_reminder_primer", mapOf("outcome" to "declined"))
                }) { Text(stringResource(R.string.billing_common_not_now)) }
            },
        )
    }
}
