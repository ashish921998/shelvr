package app.shelvr.save.pro

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.pro.BillingAccount
import app.shelvr.kit.pro.BillingConfirmation
import app.shelvr.kit.pro.PaywallAttempt
import app.shelvr.kit.pro.PaywallFunnel
import app.shelvr.save.R
import app.shelvr.save.platform.copy
import com.revenuecat.purchases.CustomerInfo
import com.revenuecat.purchases.Purchases
import com.revenuecat.purchases.awaitRestore
import com.revenuecat.purchases.customercenter.CustomerCenterListener
import com.revenuecat.purchases.models.StoreTransaction
import com.revenuecat.purchases.ui.revenuecatui.CustomVariableValue
import com.revenuecat.purchases.ui.revenuecatui.Paywall
import com.revenuecat.purchases.ui.revenuecatui.PaywallListener
import com.revenuecat.purchases.ui.revenuecatui.PaywallOptions
import com.revenuecat.purchases.ui.revenuecatui.customercenter.CustomerCenter
import com.revenuecat.purchases.ui.revenuecatui.customercenter.CustomerCenterOptions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

enum class BillingDestination { PAYWALL, MANAGE, RESTORE }

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun BillingSheet(
    destination: BillingDestination,
    pro: ProViewModel,
    onDismiss: () -> Unit,
    placement: String = "pro_gate",
    goalVariables: Map<String, String> = emptyMap(),
    onAvailabilityChanged: (Boolean) -> Unit = {},
    onConfirmed: () -> Unit = {},
    resumeAfterClose: Boolean = false,
) {
    val context = LocalContext.current
    val confirmation = remember { BillingConfirmation() }
    val confirmationState by confirmation.state.collectAsStateWithLifecycle()
    var attempt by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    var noPurchase by remember { mutableStateOf(false) }
    var offer by remember { mutableStateOf<PaywallOffer?>(null) }
    var ready by remember { mutableStateOf<ProAccount?>(null) }
    var paywall by remember { mutableStateOf<PaywallAttempt?>(null) }
    val confirmed by rememberUpdatedState(onConfirmed)
    val dismiss by rememberUpdatedState(onDismiss)
    val shown = remember { booleanArrayOf(true) }
    val environment = pro.backend.environment
    val opened = remember { pro.account.value }
    val account by pro.account.collectAsStateWithLifecycle()
    LaunchedEffect(account) { if (account != opened) dismiss() }

    fun confirm() {
        val account = ready ?: return
        val run = confirmation.sync(
            BillingAccount(account.session, account.userId),
            current = {
                val now = pro.liveAccount() ?: return@sync null
                BillingAccount(now.session, BillingIdentity.appUserId ?: return@sync null)
            },
            synchronize = { pro.client.action<Boolean>("subscriptions:syncPurchase") },
            confirmed = {
                if (shown[0] || resumeAfterClose) confirmed()
                if (shown[0]) dismiss()
            },
        ) ?: return
        pro.viewModelScope.launch { run() }
    }

    fun finish(info: CustomerInfo, restored: Boolean) {
        val entitlement = BillingIdentity.activePro(info, environment) ?: return
        val account = ready ?: return
        if (!pro.isCurrent(account) || BillingIdentity.appUserId != account.userId) return
        if (destination == BillingDestination.PAYWALL) {
            val outcome = if (restored) PaywallAttempt.Outcome.RESTORED else PaywallAttempt.Outcome.PURCHASED
            Pro.captureAll(paywall?.finish(outcome, entitlement.productIdentifier) ?: emptyList())
            val source = if (restored) PaywallFunnel.Source.RESTORE else PaywallFunnel.Source.PURCHASE
            Pro.funnel.recordAccess(source)?.let { Pro.capture("entitlement_activated", it) }
        }
        confirm()
    }

    DisposableEffect(Unit) {
        onDispose {
            shown[0] = false
            Pro.captureAll(paywall?.finish(PaywallAttempt.Outcome.CANCELLED) ?: emptyList())
        }
    }

    LaunchedEffect(attempt) {
        failed = false
        onAvailabilityChanged(true)
        if (destination == BillingDestination.PAYWALL) {
            val next = PaywallAttempt(if (attempt == 0) placement else "retry")
            paywall = next
            Pro.capture("paywall_requested", next.requested)
        }
        var reason = "identity_not_ready"
        try {
            val account = pro.liveAccount() ?: throw BillingUnavailable()
            BillingIdentity.select(context, account.userId, environment)
            if (destination == BillingDestination.PAYWALL) {
                reason = "sdk_unavailable"
                offer = PaywallOffer.load(context) ?: throw BillingUnavailable()
            }
            if (!pro.isCurrent(account)) return@LaunchedEffect
            ready = account
            val current = offer
            if (destination == BillingDestination.PAYWALL && current != null) {
                paywall?.present(current.offering.identifier, current.trialEligible)?.let {
                    Pro.capture("paywall_presentation_started", it)
                }
            }
            if (destination == BillingDestination.RESTORE) {
                val info = Purchases.sharedInstance.awaitRestore()
                if (!pro.isCurrent(account) || BillingIdentity.appUserId != account.userId) return@LaunchedEffect
                if (BillingIdentity.activePro(info, environment) == null) {
                    noPurchase = true
                } else {
                    Pro.funnel.recordAccess(PaywallFunnel.Source.RESTORE, unlessActive = true)?.let {
                        Pro.capture("entitlement_activated", it)
                    }
                    confirm()
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
            onAvailabilityChanged(false)
            paywall?.failed(reason)?.let { Pro.capture("paywall_failed", it) }
        }
    }

    val syncing = confirmationState == BillingConfirmation.State.SYNCING
    Dialog(
        onDismissRequest = { if (!syncing) onDismiss() },
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnBackPress = !syncing,
            dismissOnClickOutside = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Surface(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.testTag("billing_sheet"), color = MaterialTheme.colorScheme.background) {
            val currentOffer = offer
            when {
                noPurchase -> BillingMessage(
                    stringResource(R.string.pro_notFoundTitle),
                    copy(R.string.pro_notFoundBody, "store" to STORE),
                    action = stringResource(R.string.common_close) to onDismiss,
                )
                failed || confirmationState == BillingConfirmation.State.FAILED -> BillingMessage(
                    stringResource(if (destination == BillingDestination.RESTORE) R.string.pro_restoreFailed else R.string.pro_loadFailed),
                    null,
                    action = stringResource(R.string.common_retry) to {
                        if (confirmationState == BillingConfirmation.State.FAILED) confirm() else attempt += 1
                    },
                    close = onDismiss,
                )
                syncing -> BillingProgress(stringResource(R.string.pro_checking))
                ready != null && destination == BillingDestination.MANAGE -> CustomerCenter(
                    options = CustomerCenterOptions.Builder().setListener(
                        object : CustomerCenterListener {
                            override fun onRestoreCompleted(customerInfo: CustomerInfo) = finish(customerInfo, restored = true)
                        },
                    ).build(),
                    onDismiss = onDismiss,
                )
                ready != null && currentOffer != null -> Paywall(
                    PaywallOptions.Builder(dismissRequest = { if (confirmation.state.value != BillingConfirmation.State.SYNCING) onDismiss() })
                        .setOffering(currentOffer.offering)
                        .setShouldDisplayDismissButton(true)
                        .setCustomVariables((currentOffer.variables + goalVariables).mapValues { CustomVariableValue.String(it.value) })
                        .setListener(
                            object : PaywallListener {
                                override fun onPurchaseCompleted(customerInfo: CustomerInfo, storeTransaction: StoreTransaction) =
                                    finish(customerInfo, restored = false)

                                override fun onRestoreCompleted(customerInfo: CustomerInfo) = finish(customerInfo, restored = true)
                            },
                        )
                        .build(),
                )
                else -> BillingProgress(null)
            }
        }
    }
}

private const val STORE = "Google Play"

@Composable
private fun BillingProgress(label: String?) {
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        CircularProgressIndicator()
        if (label != null) {
            Spacer(Modifier.padding(8.dp))
            Text(label, style = MaterialTheme.typography.bodyLarge)
        }
    }
}

@Composable
private fun BillingMessage(title: String, body: String?, action: Pair<String, () -> Unit>, close: (() -> Unit)? = null) {
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().padding(32.dp).testTag("billing_message"),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
        if (body != null) {
            Spacer(Modifier.padding(6.dp))
            Text(body, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.padding(12.dp))
        Button(onClick = action.second) { Text(action.first) }
        if (close != null) TextButton(onClick = close) { Text(stringResource(R.string.common_close)) }
    }
}
