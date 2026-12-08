package app.shelvr.save.pro

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.shelvr.kit.pro.PhotoUploadFailure
import app.shelvr.kit.pro.PlanAccess
import app.shelvr.kit.pro.ProGate
import app.shelvr.kit.pro.SaveFailure
import app.shelvr.kit.saving.SaveRefused
import app.shelvr.save.R
import dev.convex.android.ConvexError
import androidx.lifecycle.compose.collectAsStateWithLifecycle

fun Throwable.saveFailure(): SaveFailure = when (this) {
    is PhotoUploadFailure -> failure
    is ConvexError -> SaveFailure.fromConvexErrorData(data)
    is SaveRefused -> SaveFailure.fromCode(code)
    else -> SaveFailure.OTHER
}

@Composable
fun rememberProGate(placement: String = "pro_gate"): ProGate {
    val scope = rememberCoroutineScope()
    return remember(placement) { ProGate(placement, scope, Pro.funnel, Pro::capture) { it.saveFailure() } }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ProGateHost(gate: ProGate, pro: ProViewModel) {
    val offered by gate.offered.collectAsStateWithLifecycle()
    val failed by gate.failed.collectAsStateWithLifecycle()
    if (offered) {
        BillingSheet(BillingDestination.PAYWALL, pro, onDismiss = gate::dismissed, placement = gate.placement, onConfirmed = gate::confirmed)
    }
    if (failed) {
        AlertDialog(
            onDismissRequest = gate::acknowledgeFailure,
            modifier = Modifier.semantics { testTagsAsResourceId = true },
            confirmButton = { TextButton(onClick = gate::acknowledgeFailure) { Text(stringResource(R.string.common_close)) } },
            title = { Text(stringResource(R.string.errors_tryAgain)) },
        )
    }
}

@Composable
fun ProActionGate(placement: String, pro: ProViewModel) {
    val gate = rememberProGate(placement)
    var offered by rememberSaveable(placement) { mutableStateOf(false) }
    LaunchedEffect(placement) {
        if (!offered) {
            offered = true
            gate.askToPurchase()
        }
    }
    GateMessage(stringResource(R.string.pro_unlockShelvr), null, "pro_action_gate") {
        Button(onClick = { gate.askToPurchase() }) { Text(stringResource(R.string.planGate_seePlans)) }
    }
    ProGateHost(gate, pro)
}

@Composable
fun PlanGate(pro: ProViewModel, extra: @Composable () -> Unit = {}) {
    var sheet by remember { mutableStateOf<BillingDestination?>(null) }
    GateMessage(stringResource(R.string.planGate_title), stringResource(R.string.planGate_body), "plan_gate") {
        Button(
            onClick = { sheet = BillingDestination.PAYWALL },
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("plan_gate_see_plans"),
        ) { Text(stringResource(R.string.planGate_seePlans)) }
        TextButton(onClick = { sheet = BillingDestination.RESTORE }, modifier = Modifier.testTag("plan_gate_restore")) {
            Text(stringResource(R.string.pro_restore))
        }
        extra()
    }
    sheet?.let {
        BillingSheet(it, pro, onDismiss = { sheet = null }, placement = "plan_gate", onConfirmed = pro::retry)
    }
}

@Composable
fun PersonalAccess(close: () -> Unit, content: @Composable () -> Unit) {
    val pro = activityPro()
    val access by pro.access.collectAsStateWithLifecycle()
    if (access.restrictsPersonalAccess) PersonalAccessGate(access, pro, close) else content()
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun PersonalAccessDialog(access: PlanAccess, pro: ProViewModel, close: () -> Unit) {
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) { PersonalAccessGate(access, pro, close) }
    }
}

@Composable
private fun PersonalAccessGate(access: PlanAccess, pro: ProViewModel, close: () -> Unit) {
    val dismiss: @Composable () -> Unit = {
        TextButton(onClick = close, modifier = Modifier.testTag("plan_gate_close")) { Text(stringResource(R.string.common_close)) }
    }
    if (access.locked) {
        PlanGate(pro, dismiss)
    } else {
        GateMessage(stringResource(R.string.pro_checking), null, "plan_loading") {
            if (access.failed) {
                Button(onClick = pro::retry) { Text(stringResource(R.string.common_retry)) }
            } else {
                CircularProgressIndicator()
            }
            dismiss()
        }
    }
}

@Composable
private fun GateMessage(title: String, body: String?, tag: String, actions: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp).testTag(tag),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(title, style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
        if (body != null) {
            Spacer(Modifier.padding(6.dp))
            Text(body, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        Spacer(Modifier.padding(12.dp))
        actions()
    }
}
