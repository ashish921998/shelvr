package app.shelvr.save.pro

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.pro.CancelSurveyEligibility
import app.shelvr.kit.pro.CancelSurveyResponse
import app.shelvr.save.R
import app.shelvr.save.platform.Analytics
import com.revenuecat.purchases.CacheFetchPolicy
import com.revenuecat.purchases.Purchases
import com.revenuecat.purchases.awaitCustomerInfo
import com.revenuecat.purchases.PeriodType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

@Serializable
private data class SurveyStatus(val asked: Boolean)

@Serializable
private data class SurveyResult(val accepted: Boolean)

class PendingSurveyResponses(private val context: Context) {
    private fun store() = context.getSharedPreferences("cancel-survey", Context.MODE_PRIVATE)

    suspend fun save(id: String, response: CancelSurveyResponse): Boolean =
        withContext(Dispatchers.IO) { store().edit().putString(id, response.raw).commit() }

    suspend fun pending(id: String): CancelSurveyResponse? =
        withContext(Dispatchers.IO) { CancelSurveyResponse.from(store().getString(id, null)) }

    suspend fun clear(id: String) {
        withContext(Dispatchers.IO) { store().edit().remove(id).commit() }
    }
}

@Composable
fun CancelSurveyDelivery(pro: ProViewModel) {
    val context = LocalContext.current
    val responses = remember { PendingSurveyResponses(context) }
    val account by pro.account.collectAsStateWithLifecycle()
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val active = lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    LaunchedEffect(active, account) {
        val owner = account ?: return@LaunchedEffect
        if (active) pro.deliverSurvey(owner, responses)
    }
}

suspend fun ProViewModel.deliverSurvey(owner: ProAccount, responses: PendingSurveyResponses) {
    if (surveyDelivering || !isCurrent(owner)) return
    val id = owner.userId
    surveyDelivering = true
    try {
        val response = responses.pending(id) ?: return
        if (!isCurrent(owner)) return
        val result = client.mutation<SurveyResult>("cancelSurvey:respond", response.respondArgs)
        if (!isCurrent(owner)) return
        responses.clear(id)
        if (!result.accepted) return
        if (response == CancelSurveyResponse.SKIPPED) {
            Pro.capture("cancel_survey_dismissed")
        } else {
            Pro.capture("cancel_survey_submitted", mapOf("reason" to response.raw, "survey_source" to "next_visit_card"))
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        if (isCurrent(owner)) Analytics.failure("cancel_survey_response_failed")
    } finally {
        surveyDelivering = false
    }
}

@Composable
fun CancelSurveyCard(pro: ProViewModel, home: Boolean) {
    val context = LocalContext.current
    val responses = remember { PendingSurveyResponses(context) }
    val account by pro.account.collectAsStateWithLifecycle()
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val active = lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    var eligibility by remember { mutableStateOf(CancelSurveyEligibility.UNCHECKED) }
    var error by remember { mutableStateOf(false) }
    var refusals by remember { mutableIntStateOf(pro.surveyClaimRefusals) }
    val user = account?.userId

    suspend fun consider(id: String) {
        val owner = account ?: return
        try {
            val status = pro.client.subscribe<SurveyStatus>("cancelSurvey:getStatus").first().getOrThrow()
            if (!pro.isCurrent(owner)) return
            if (status.asked && pro.surveyClaim == SurveyClaim.NONE) {
                eligibility = CancelSurveyEligibility.INELIGIBLE
                return
            }
            BillingIdentity.select(context, id, pro.backend.environment)
            if (!pro.isCurrent(owner) || BillingIdentity.appUserId != id) return
            val info = Purchases.sharedInstance.awaitCustomerInfo(CacheFetchPolicy.FETCH_CURRENT)
            if (!pro.isCurrent(owner) || BillingIdentity.appUserId != id) return
            val cancelledTrial = info.entitlements.active.values.any { it.periodType == PeriodType.TRIAL && !it.willRenew }
            eligibility = if (cancelledTrial) CancelSurveyEligibility.CANCELLED else CancelSurveyEligibility.INELIGIBLE
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (pro.isCurrent(owner)) Analytics.failure("cancel_survey_eligibility_check_failed")
            eligibility = CancelSurveyEligibility.UNCHECKED
        }
    }

    LaunchedEffect(home, active, user) {
        refusals = pro.surveyClaimRefusals
        eligibility = eligibility.forVisit(home, active)
        val id = user ?: return@LaunchedEffect
        if (!active) return@LaunchedEffect
        if (home && eligibility == CancelSurveyEligibility.UNCHECKED) consider(id)
    }

    val showing = pro.surveyClaimRefusals == refusals && eligibility == CancelSurveyEligibility.CANCELLED && home && active
    DisposableEffect(showing) {
        pro.surveyShowing = showing
        onDispose { pro.surveyShowing = false }
    }
    if (!showing) return

    LaunchedEffect(Unit) {
        val owner = account ?: return@LaunchedEffect
        if (pro.surveyClaim != SurveyClaim.NONE) return@LaunchedEffect
        pro.surveyClaim = SurveyClaim.CLAIMING
        pro.viewModelScope.launch {
            val accepted = try {
                pro.client.mutation<SurveyResult>("cancelSurvey:markShown").accepted
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (pro.isCurrent(owner)) Analytics.failure("cancel_survey_claim_failed")
                false
            }
            if (!pro.isCurrent(owner)) return@launch
            if (accepted) {
                pro.surveyClaim = SurveyClaim.CLAIMED
                Pro.capture("cancel_survey_shown")
            } else {
                pro.surveyClaim = SurveyClaim.NONE
                pro.surveyClaimRefusals += 1
            }
        }
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth().testTag("cancel_survey"),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(stringResource(R.string.cancelSurvey_title), style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.cancelSurvey_body), style = MaterialTheme.typography.bodySmall)
            for (response in CancelSurveyResponse.entries) {
                TextButton(
                    enabled = pro.surveyClaim == SurveyClaim.CLAIMED,
                    onClick = {
                        val owner = account ?: return@TextButton
                        pro.surveyClaim = SurveyClaim.NONE
                        pro.viewModelScope.launch {
                            val saved = responses.save(owner.userId, response)
                            if (!pro.isCurrent(owner)) return@launch
                            if (!saved) {
                                error = true
                                pro.surveyClaim = SurveyClaim.CLAIMED
                                return@launch
                            }
                            eligibility = CancelSurveyEligibility.INELIGIBLE
                            pro.deliverSurvey(owner, responses)
                        }
                    },
                ) { Text(stringResource(response.label())) }
            }
            if (error) Text(stringResource(R.string.errors_retrySoon), style = MaterialTheme.typography.bodySmall)
        }
    }
}

private fun CancelSurveyResponse.label(): Int = when (this) {
    CancelSurveyResponse.TOO_EXPENSIVE -> R.string.cancelSurvey_tooExpensive
    CancelSurveyResponse.NOT_USEFUL_ENOUGH -> R.string.cancelSurvey_notUseful
    CancelSurveyResponse.MISSING_FEATURE -> R.string.cancelSurvey_missingFeature
    CancelSurveyResponse.OTHER -> R.string.cancelSurvey_other
    CancelSurveyResponse.SKIPPED -> R.string.cancelSurvey_skip
}
