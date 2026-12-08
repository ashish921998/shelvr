package app.shelvr.save.onboarding

import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.shelvr.kit.onboarding.OnboardingCompletion
import app.shelvr.kit.onboarding.OnboardingHandoff
import app.shelvr.kit.onboarding.OnboardingProgress
import app.shelvr.kit.onboarding.OnboardingProgress.Step
import app.shelvr.kit.onboarding.PaywallGoal
import app.shelvr.kit.onboarding.SampleReel
import app.shelvr.kit.onboarding.WelcomeHandoff
import app.shelvr.kit.onboarding.WelcomePurpose
import app.shelvr.kit.platform.copy.CopyTemplate
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import app.shelvr.save.pro.BillingDestination
import app.shelvr.save.pro.BillingSheet
import app.shelvr.save.pro.EntitlementRow
import app.shelvr.save.pro.activityPro
import app.shelvr.save.progressTrack
import app.shelvr.save.push.NotificationPermission
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

@Composable
fun OnboardingFlow(account: String?, onSignIn: ((WelcomePurpose) -> Unit)?, onFinished: () -> Unit = {}) {
    val context = LocalContext.current
    val app = context.applicationContext as ShelvrApplication
    val store = app.onboarding
    var loaded by remember(account) { mutableStateOf<Pair<OnboardingProgress, List<SampleReel>>?>(null) }
    LaunchedEffect(account) {
        val reels = store.reels()
        val progress = store.io { OnboardingProgress.decode(string(WelcomeHandoff.progressKey(account))) } ?: OnboardingProgress()
        loaded = progress to reels
    }
    val ready = loaded
    if (ready == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
    } else {
        OnboardingForm(account, ready.first, ready.second, onSignIn, onFinished)
    }
}

@Composable
private fun OnboardingForm(
    account: String?,
    initial: OnboardingProgress,
    reels: List<SampleReel>,
    onSignIn: ((WelcomePurpose) -> Unit)?,
    onFinished: () -> Unit,
) {
    val context = LocalContext.current
    val app = context.applicationContext as ShelvrApplication
    val store = app.onboarding
    val pro = activityPro()
    val scope = rememberCoroutineScope()
    var progress by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var paywall by remember { mutableStateOf(false) }
    var purchased by remember { mutableStateOf(false) }
    var free by remember { mutableStateOf(false) }
    var unavailable by remember { mutableStateOf(false) }
    var practiceShare by remember { mutableStateOf(false) }
    var carousel by remember { mutableIntStateOf(0) }
    var entered by remember { mutableStateOf(System.currentTimeMillis()) }
    val completion = remember { OnboardingCompletion() }
    val done = remember { booleanArrayOf(false) }
    val reel = reels.firstOrNull { it.id == (progress.city ?: SampleReel.DEFAULT_CITY) }
    val cityName = reel?.let { CITY_NAMES[it.id] }?.let { stringResource(it) }
    val chosenCityName = progress.city?.let(CITY_NAMES::get)?.let { stringResource(it) }
    val goalCopy = GOAL_COPY.mapValues { (_, id) -> stringResource(id) }
    val passportHeadline = copy(R.plurals.passport_paywallHeadline, progress.visitedCities.size)
    val locale = stringResource(R.string.copy_locale)

    fun update(next: OnboardingProgress) {
        progress = next
    }

    LaunchedEffect(account) {
        snapshotFlow { progress }.drop(1).conflate().collect { latest ->
            store.io { if (!done[0]) edit { putString(WelcomeHandoff.progressKey(account), latest.encode()) } }
        }
    }

    fun recordCompletion(skipped: Boolean) {
        if (progress.completed?.contains(progress.step) == true) return
        update(progress.copy(completed = progress.completed.orEmpty() + progress.step))
        Analytics.capture(
            "onboarding_step_completed",
            progress.stepProperties() + mapOf("skipped" to skipped, "duration_ms" to maxOf(0L, System.currentTimeMillis() - entered)),
        )
    }

    fun finish() {
        val owner = account ?: return
        val entry = OnboardingHandoff(
            cities = progress.visitedCities.sorted(),
            url = if (progress.skippedShare) null else reel?.url,
            operation = progress.demoOperationId,
        )
        val finishing = progress
        scope.launch {
            try {
                store.io {
                    completion.commit(owner, app.backend.currentSession?.userId) {
                        check(
                            commit {
                                putString(WelcomeHandoff.handoffKey(owner), entry.encode())
                                putFlag(WelcomeHandoff.completedKey(owner), true)
                                putFlag(WelcomeHandoff.FINISHED_KEY, true)
                                putFlag(OnboardingStore.NOTIFICATIONS_DECIDED, true)
                                remove(WelcomeHandoff.progressKey(owner))
                            },
                        )
                    }?.also { done[0] = true }
                } ?: return@launch
                Analytics.capture("onboarding_completed", finishing.completedProperties)
                onFinished()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed = true
            }
        }
    }

    suspend fun checkAccess(skipped: Boolean) {
        try {
            if (account == null) {
                recordCompletion(skipped)
                val draft = progress.copy(awaitingAccountAccess = true)
                update(draft)
                store.io { edit { putString(WelcomeHandoff.progressKey(null), draft.encode()) } }
                onSignIn?.invoke(WelcomePurpose.AFTER_QUESTIONS)
                return
            }
            if (app.backend.currentSession?.userId != account) return
            val plan = app.client.subscribe<EntitlementRow>("subscriptions:getEntitlement").first().getOrThrow()
            if (app.backend.currentSession?.userId != account) return
            if (plan.plan.entitled(System.currentTimeMillis())) {
                recordCompletion(skipped)
                purchased = true
                finish()
                return
            }
            val open = app.client.subscribe<Boolean>("freeSaves:freePlanOpen").first().getOrThrow()
            if (app.backend.currentSession?.userId != account) return
            update(progress.copy(awaitingAccountAccess = null))
            recordCompletion(skipped)
            free = open
            purchased = false
            unavailable = false
            paywall = true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        } finally {
            busy = false
        }
    }

    val activity = LocalActivity.current
    var rationaleBefore by rememberSaveable { mutableStateOf(false) }
    var grantedBefore by rememberSaveable { mutableStateOf(false) }
    val notificationRequest = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        Analytics.capture("onboarding_notifications", mapOf("action" to "allow", "granted" to granted))
        NotificationPermission.captureResult(granted, activity, rationaleBefore, wasGranted = grantedBefore)
        if (granted) app.push.retryEnrollment() else app.push.refresh()
        scope.launch { checkAccess(skipped = false) }
    }

    fun proceed(skip: Boolean) {
        if (busy) return
        failed = false
        when {
            progress.step == Step.CAROUSEL && !skip && carousel < 2 -> carousel += 1
            progress.step == Step.NOTIFICATIONS -> {
                busy = true
                scope.launch {
                    if (!skip && NotificationPermission.undecided(context)) {
                        NotificationPermission.markAsked(context)
                        rationaleBefore = NotificationPermission.rationale(activity)
                        grantedBefore = NotificationPermission.granted(context)
                        notificationRequest.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else {
                        val granted = !skip && NotificationPermission.granted(context)
                        Analytics.capture("onboarding_notifications", mapOf("action" to if (skip) "skip" else "allow", "granted" to granted))
                        checkAccess(skip)
                    }
                }
            }
            progress.step == Step.CAROUSEL -> {
                busy = true
                scope.launch {
                    if (NotificationPermission.undecided(context)) {
                        recordCompletion(skip)
                        update(progress.advance())
                        busy = false
                    } else {
                        checkAccess(skip)
                    }
                }
            }
            else -> {
                recordCompletion(skip)
                update(progress.advance(skipping = skip))
            }
        }
    }

    LaunchedEffect(progress.step) {
        entered = System.currentTimeMillis()
        if (progress.viewed?.contains(progress.step) != true) {
            update(progress.copy(viewed = progress.viewed.orEmpty() + progress.step))
            Analytics.capture("onboarding_step_viewed", progress.stepProperties())
        }
    }
    LaunchedEffect(Unit) {
        if (account != null && progress.awaitingAccountAccess == true) {
            busy = true
            checkAccess(skipped = false)
        } else if (progress.step == Step.NOTIFICATIONS && !NotificationPermission.undecided(context)) {
            carousel = 2
            update(progress.copy(step = Step.CAROUSEL))
        }
    }
    BackHandler(enabled = progress.step != Step.OPENER) { update(progress.back()) }

    Column(Modifier.fillMaxSize().safeDrawingPadding().testTag("onboarding_${progress.step.id}")) {
        if (progress.step != Step.OPENER) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { update(progress.back()) }, enabled = !busy, modifier = Modifier.testTag("onboarding_back")) {
                    Icon(painterResource(R.drawable.ic_back), contentDescription = stringResource(R.string.common_back))
                }
                Spacer(Modifier.weight(1f))
                LinearProgressIndicator(
                    progress = { progress.step.ordinal.toFloat() / (Step.entries.size - 1) },
                    modifier = Modifier.width(128.dp),
                    trackColor = MaterialTheme.colorScheme.progressTrack,
                )
                Spacer(Modifier.weight(1f))
                TextButton(onClick = { proceed(skip = true) }, enabled = !busy, modifier = Modifier.testTag("onboarding_skip")) {
                    Text(stringResource(R.string.onboardingQ_skip))
                }
            }
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().then(
                if (progress.step == Step.OPENER || progress.step == Step.CAROUSEL) Modifier else Modifier.verticalScroll(rememberScrollState()),
            ).padding(horizontal = 24.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            OnboardingStepContent(
                progress = progress,
                reels = reels,
                reel = reel,
                cityName = cityName,
                carousel = carousel,
                onCarousel = { carousel = it },
                update = ::update,
                proceed = { proceed(skip = false) },
            )
            if (failed) {
                Text(
                    stringResource(R.string.errors_tryAgain),
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.testTag("onboarding_error"),
                )
            }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp)) {
            val label = when (progress.step) {
                Step.AHA_SHARE -> R.string.common_share
                Step.OPENER -> R.string.opener_getStarted
                Step.NOTIFICATIONS -> R.string.onboardingNotify_allow
                else -> R.string.common_continue
            }
            val blocked = (progress.step == Step.GOAL && progress.goals.isEmpty()) ||
                (progress.step == Step.SAVED_COUNT && progress.savedCount == null) ||
                (progress.step == Step.BEEN && progress.visitedCities.isEmpty()) ||
                (progress.step == Step.CITY && progress.city == null)
            Button(
                onClick = { if (progress.step == Step.AHA_SHARE) practiceShare = true else proceed(skip = false) },
                enabled = !busy && !blocked,
                modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("onboarding_continue"),
            ) {
                if (busy) {
                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                } else {
                    Text(stringResource(label), style = MaterialTheme.typography.titleMedium)
                }
            }
            if (progress.step == Step.OPENER && onSignIn != null) {
                TextButton(
                    onClick = { onSignIn(WelcomePurpose.EXISTING) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("welcome_sign_in"),
                ) {
                    Text(
                        stringResource(R.string.onboarding_haveAccount) + " " + stringResource(R.string.onboarding_signIn),
                        textAlign = TextAlign.Center,
                        color = MaterialTheme.colorScheme.onBackground,
                    )
                }
            }
        }
    }

    if (practiceShare) {
        PracticeShareGuide(onDismiss = { practiceShare = false }) {
            practiceShare = false
            proceed(skip = false)
        }
    }
    fun closePaywall() {
        paywall = false
        if (purchased || free || unavailable) {
            finish()
        } else if (progress.step == Step.NOTIFICATIONS) {
            carousel = 2
            update(progress.copy(step = Step.CAROUSEL))
        }
    }
    if (paywall) {
        BillingSheet(
            destination = BillingDestination.PAYWALL,
            pro = pro,
            onDismiss = ::closePaywall,
            placement = "onboarding",
            goalVariables = PaywallGoal.variables(
                progress,
                chosenCityName,
                copy = { key, city -> goalCopy[key]?.let { CopyTemplate.fill(it, mapOf("city" to city), locale) }.orEmpty() },
                passportHeadline = { passportHeadline },
            ),
            onAvailabilityChanged = { available ->
                unavailable = !available
                if (!available) closePaywall()
            },
            onConfirmed = { purchased = true },
        )
    }
}
