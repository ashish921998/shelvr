package app.shelvr.save.onboarding

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import app.shelvr.kit.Backend
import app.shelvr.kit.onboarding.OnboardingHandoff
import app.shelvr.kit.onboarding.OnboardingStampReplay
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.Analytics
import app.shelvr.save.pro.ProViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first

@Composable
fun OnboardingReplay(app: ShelvrApplication, account: String, pro: ProViewModel) {
    val store = app.onboarding
    val backend = app.backend
    fun scope(): OnboardingStampReplay.Scope {
        val session = backend.currentSession
        return when {
            session == null -> if (backend.state.value == Backend.State.SignedOut) OnboardingStampReplay.Scope.ENDED else OnboardingStampReplay.Scope.SUSPENDED
            session.userId == account -> OnboardingStampReplay.Scope.ACTIVE
            else -> OnboardingStampReplay.Scope.ENDED
        }
    }
    LaunchedEffect(account) {
        OnboardingStampReplay.run(
            account = account,
            scope = ::scope,
            pending = { store.io { readHandoff(account) } },
            claim = { cities -> app.client.mutation<Double>("cityStamps:claimOnboardingCityStamps", mapOf("cities" to cities)) },
            store = { _ ->
                store.io { readHandoff(account)?.let { latest -> storeHandoff(account, latest.remaining(afterStamps = true)) } }
            },
            record = { claim -> Analytics.capture("passport_city_stamps_claimed", mapOf("picked" to claim.picked, "stamped" to claim.stamped)) },
        )
    }
    LaunchedEffect(account) {
        var wait = 2_000L
        while (true) {
            val entry = store.io { readHandoff(account) } ?: return@LaunchedEffect
            val url = entry.url ?: return@LaunchedEffect
            if (scope() == OnboardingStampReplay.Scope.ENDED) return@LaunchedEffect
            try {
                pro.access.first { access ->
                    val allowance = access.allowance
                    access.owner == account && !access.loading &&
                        OnboardingHandoff.canSave(access.pro, allowance?.open == true, allowance?.left ?: 0)
                }
                if (scope() != OnboardingStampReplay.Scope.ACTIVE) throw IllegalStateException("session not active")
                app.client.mutation<String>(
                    "items:createLinkItem",
                    mapOf("url" to url, "operationId" to entry.operation, "saveSource" to "onboarding_demo") +
                        listOfNotNull(Analytics.sessionId()?.let { "analyticsSessionId" to it }),
                )
                if (scope() != OnboardingStampReplay.Scope.ACTIVE) return@LaunchedEffect
                val written = store.io {
                    val latest = readHandoff(account)?.takeIf { it.operation == entry.operation } ?: return@io false
                    storeHandoff(account, latest.remaining(afterStamps = false))
                    true
                }
                if (written) Analytics.capture("onboarding_demo_submitted")
                return@LaunchedEffect
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                delay(wait)
                wait = minOf(60_000L, wait * 2)
            }
        }
    }
}
