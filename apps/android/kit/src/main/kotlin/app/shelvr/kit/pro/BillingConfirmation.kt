package app.shelvr.kit.pro

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class BillingAccount(val session: Long, val userId: String)

class BillingConfirmation {
    enum class State { IDLE, SYNCING, FAILED, CONFIRMED }

    private val mutableState = MutableStateFlow(State.IDLE)
    val state: StateFlow<State> = mutableState.asStateFlow()

    fun sync(
        account: BillingAccount,
        current: () -> BillingAccount?,
        synchronize: suspend () -> Boolean,
        confirmed: () -> Unit,
    ): (suspend () -> Unit)? {
        if (current() != account || (state.value != State.IDLE && state.value != State.FAILED)) return null
        mutableState.value = State.SYNCING
        return run@{
            if (current() != account) { mutableState.value = State.IDLE; return@run }
            try {
                val active = synchronize()
                if (current() != account) { mutableState.value = State.IDLE; return@run }
                if (!active) { mutableState.value = State.FAILED; return@run }
                mutableState.value = State.CONFIRMED
                confirmed()
            } catch (cancelled: CancellationException) {
                mutableState.value = State.IDLE
                throw cancelled
            } catch (_: Exception) {
                mutableState.value = if (current() == account) State.FAILED else State.IDLE
            }
        }
    }
}

data class PaywallEligibility(val eligible: Set<String>, val useAlternate: Boolean) {
    enum class Status { ELIGIBLE, INELIGIBLE, UNKNOWN }

    companion object {
        suspend fun check(
            products: List<String>,
            hasAlternate: Boolean,
            lookup: suspend (List<String>) -> Map<String, Status>,
        ): PaywallEligibility {
            val results = lookup(products)
            val eligible = results.filterValues { it == Status.ELIGIBLE }.keys
            return PaywallEligibility(eligible, hasAlternate && eligible.isEmpty() && Status.INELIGIBLE in results.values)
        }
    }
}
