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
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.pro.PlanAccess
import app.shelvr.save.R

@Composable
fun ProSection(pro: ProViewModel = viewModel(), home: Boolean = true) {
    val access by pro.access.collectAsStateWithLifecycle()
    var billing by remember { mutableStateOf<BillingDestination?>(null) }
    var photo by remember { mutableStateOf(false) }
    TrialReminderObserver(pro, home)
    Column {
        CancelSurveyCard(pro, home)
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth().padding(top = 12.dp).testTag("pro_section"),
        ) {
            Column(Modifier.padding(16.dp)) {
                Text(planTitle(access), style = MaterialTheme.typography.titleMedium, modifier = Modifier.testTag("plan_status"))
                if (access.locked) Text(stringResource(R.string.billing_plan_gate_body), style = MaterialTheme.typography.bodySmall)
                FlowRow {
                    if (!access.pro) {
                        TextButton(onClick = { billing = BillingDestination.PAYWALL }, modifier = Modifier.testTag("see_plans")) {
                            Text(stringResource(R.string.billing_plan_gate_see_plans))
                        }
                    }
                    TextButton(onClick = { billing = BillingDestination.RESTORE }, modifier = Modifier.testTag("restore")) {
                        Text(stringResource(R.string.billing_pro_restore))
                    }
                    if (access.pro) {
                        TextButton(onClick = { billing = BillingDestination.MANAGE }, modifier = Modifier.testTag("manage")) {
                            Text(stringResource(R.string.billing_pro_manage))
                        }
                    }
                    if (!access.loading) {
                        TextButton(onClick = { photo = true }, modifier = Modifier.testTag("save_photo")) {
                            Text(stringResource(R.string.billing_item_photo))
                        }
                    }
                }
            }
        }
    }
    billing?.let { BillingSheet(it, pro, onDismiss = { billing = null }, placement = if (access.locked) "plan_gate" else "pro_gate", onConfirmed = pro::retry) }
    if (photo) PhotoSaveScreen(pro, onDone = { photo = false })
}

@Composable
private fun planTitle(access: PlanAccess): String {
    val plan = access.plan
    val allowance = access.allowance
    return when {
        access.loading -> stringResource(R.string.billing_pro_checking)
        access.pro && plan?.status == "lifetime" -> stringResource(R.string.billing_pro_lifetime)
        access.pro && plan?.status == "trialing" -> stringResource(R.string.billing_pro_trial)
        access.pro -> "Shelvr Pro"
        allowance != null && allowance.left > 0 -> pluralStringResource(R.plurals.billing_free_plan_left_title, allowance.left, allowance.left)
        allowance != null -> stringResource(R.string.billing_free_plan_used_title, allowance.limit)
        plan?.status == "lapsed" -> stringResource(R.string.billing_pro_lapsed)
        else -> stringResource(R.string.billing_plan_gate_title)
    }
}
