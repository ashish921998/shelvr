package app.shelvr.save.pro

import android.app.Application
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.Backend
import app.shelvr.kit.pro.FreeSaves
import app.shelvr.kit.pro.PlanAccess
import app.shelvr.kit.pro.ServerPlan
import app.shelvr.save.ShelvrApplication
import dev.convex.android.ConvexClientWithAuth
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

@Serializable
data class EntitlementRow(val status: String, val expiresAt: Double? = null) {
    val plan: ServerPlan get() = ServerPlan(status, expiresAt)
}

@Serializable
data class FreeSavesRow(val open: Boolean, val limit: Double, val left: Double) {
    val allowance: FreeSaves get() = FreeSaves(open, limit.toInt(), left.toInt())
}

@Composable
fun activityPro(): ProViewModel = viewModel(LocalActivity.current as ComponentActivity)

enum class SurveyClaim { NONE, CLAIMING, CLAIMED }

data class ProAccount(val userId: String, val session: Long)

private data class Owned<T>(val owner: String?, val value: T)

private sealed interface Read<out T> {
    data object Waiting : Read<Nothing>

    data object Failed : Read<Nothing>

    data class Value<T>(val value: T) : Read<T>
}

@OptIn(ExperimentalCoroutinesApi::class)
class ProViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ShelvrApplication
    val backend: Backend = app.backend
    val client: ConvexClientWithAuth<String> = app.client
    var surveyClaim by mutableStateOf(SurveyClaim.NONE)
    var surveyClaimRefusals by mutableIntStateOf(0)
    var surveyDelivering = false
    var surveyShowing by mutableStateOf(false)
    private val retries = MutableStateFlow(0)

    val account: StateFlow<ProAccount?> = combine(backend.state, backend.sessions) { state, session ->
        (state as? Backend.State.SignedIn)?.let { ProAccount(it.userId, session) }
    }.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    init {
        viewModelScope.launch {
            var held: ProAccount? = null
            account.collect { now ->
                if (held != null && held != now) {
                    surveyClaim = SurveyClaim.NONE
                    Pro.funnel.reset()
                }
                held = now
            }
        }
    }

    fun liveAccount(): ProAccount? = backend.currentSession?.let { ProAccount(it.userId, it.number) }

    fun isCurrent(account: ProAccount): Boolean = liveAccount() == account

    private val plan: Flow<Owned<Read<ServerPlan>>> = combine(account, retries) { owner, _ -> owner }.flatMapLatest { owner ->
        if (owner == null) {
            flowOf(Owned(null, Read.Waiting))
        } else {
            subscribe<EntitlementRow>("subscriptions:getEntitlement").map { Owned(owner.userId, it.toPlan()) }
        }
    }

    private fun Read<EntitlementRow>.toPlan(): Read<ServerPlan> = when (this) {
        is Read.Value -> Read.Value(value.plan)
        Read.Waiting -> Read.Waiting
        Read.Failed -> Read.Failed
    }

    private val entitled: Flow<Pair<Owned<Read<ServerPlan>>, Boolean>> = plan.transformLatest { owned ->
        val read = owned.value
        if (read !is Read.Value) {
            emit(owned to false)
            return@transformLatest
        }
        val row = read.value
        val pro = row.entitled(System.currentTimeMillis())
        observe(owned.owner, row, pro)
        emit(owned to pro)
        val expires = row.expiresAt ?: return@transformLatest
        if (!pro) return@transformLatest
        while (true) {
            val remaining = expires.toLong() - System.currentTimeMillis()
            if (remaining <= 0) break
            delay(minOf(remaining, 60_000L))
        }
        val after = row.entitled(System.currentTimeMillis())
        observe(owned.owner, row, after)
        emit(owned to after)
    }

    private fun observe(owner: String?, row: ServerPlan, pro: Boolean) {
        Pro.funnel.observe(owner, if (pro) row.status else null)?.let { Pro.capture("entitlement_activated", it) }
    }

    val access: StateFlow<PlanAccess> = entitled.flatMapLatest { (owned, pro) ->
        val owner = owned.owner
        val read = owned.value
        when {
            read is Read.Failed -> flowOf(PlanAccess(failed = true, owner = owner))
            read !is Read.Value -> flowOf(PlanAccess(owner = owner))
            pro -> flowOf(PlanAccess(plan = read.value, pro = true, owner = owner))
            else -> retries.flatMapLatest {
                flow {
                    emit(PlanAccess(plan = read.value, owner = owner))
                    emitAll(
                        subscribe<FreeSavesRow?>("freeSaves:getFreeSaves").map { allowance ->
                            when (allowance) {
                                is Read.Value -> PlanAccess(plan = read.value, allowance = allowance.value?.allowance, receivedAllowance = true, owner = owner)
                                Read.Failed -> PlanAccess(plan = read.value, failed = true, owner = owner)
                                Read.Waiting -> PlanAccess(plan = read.value, owner = owner)
                            }
                        },
                    )
                }
            }
        }
    }.distinctUntilChanged().stateIn(viewModelScope, SharingStarted.Eagerly, PlanAccess())

    private val photoResume = MutableStateFlow<String?>(null)
    val resumedPhoto: StateFlow<String?> = photoResume

    fun resumePhoto(operationId: String) {
        photoResume.value = operationId
    }

    fun claimPhotoResume(operationId: String): Boolean = photoResume.compareAndSet(operationId, null)

    fun retry() {
        retries.value += 1
    }

    private inline fun <reified T> subscribe(name: String): Flow<Read<T>> = flow {
        emit(Read.Waiting)
        emitAll(
            client.subscribe<T>(name).map { result ->
                result.fold(onSuccess = { Read.Value(it) }, onFailure = { if (it is CancellationException) throw it else Read.Failed })
            },
        )
    }
}
