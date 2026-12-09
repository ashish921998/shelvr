package app.shelvr.save.pro

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.pro.PlanAccess
import app.shelvr.save.R
import app.shelvr.save.platform.copy

@Composable
fun ProSection(pro: ProViewModel) {
    val access by pro.access.collectAsStateWithLifecycle()
    var billing by rememberSaveable { mutableStateOf<BillingDestination?>(null) }
    var photo by rememberSaveable { mutableStateOf(false) }
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth().padding(top = 12.dp).testTag("pro_section"),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(planTitle(access), style = MaterialTheme.typography.titleMedium, modifier = Modifier.testTag("plan_status"))
            if (access.locked) Text(stringResource(R.string.planGate_body), style = MaterialTheme.typography.bodySmall)
            FlowRow {
                if (access.failed) {
                    TextButton(onClick = pro::retry, modifier = Modifier.testTag("plan_retry")) {
                        Text(stringResource(R.string.common_retry))
                    }
                }
                if (!access.pro) {
                    TextButton(onClick = { billing = BillingDestination.PAYWALL }, modifier = Modifier.testTag("see_plans")) {
                        Text(stringResource(R.string.planGate_seePlans))
                    }
                }
                TextButton(onClick = { billing = BillingDestination.RESTORE }, modifier = Modifier.testTag("restore")) {
                    Text(stringResource(R.string.pro_restore))
                }
                if (access.pro) {
                    TextButton(onClick = { billing = BillingDestination.MANAGE }, modifier = Modifier.testTag("manage")) {
                        Text(stringResource(R.string.pro_manage))
                    }
                }
                if (!access.loading) {
                    TextButton(onClick = { photo = true }, modifier = Modifier.testTag("save_photo")) {
                        Text(stringResource(R.string.item_photo))
                    }
                }
            }
        }
    }
    val status = access.plan?.status
    val lapsed = !access.pro && status != null && status != "none"
    billing?.let { BillingSheet(it, pro, onDismiss = { billing = null }, placement = if (lapsed) "profile_lapsed" else "profile", onConfirmed = pro::retry) }
    if (photo) PhotoSaveScreen(pro, onDone = { photo = false })
}

@Composable
private fun planTitle(access: PlanAccess): String {
    val plan = access.plan
    val allowance = access.allowance
    return when {
        access.failed -> stringResource(R.string.errors_connection)
        access.loading -> stringResource(R.string.pro_checking)
        access.pro && plan?.status == "lifetime" -> stringResource(R.string.pro_lifetime)
        access.pro && plan?.status == "trialing" -> stringResource(R.string.pro_trial)
        access.pro -> "Pro"
        allowance != null && allowance.left > 0 -> copy(R.plurals.freePlan_leftTitle, allowance.left)
        allowance != null -> copy(R.string.freePlan_usedTitle, "limit" to allowance.limit.toString())
        plan?.status == "lapsed" -> stringResource(R.string.pro_lapsed)
        else -> stringResource(R.string.planGate_title)
    }
}
