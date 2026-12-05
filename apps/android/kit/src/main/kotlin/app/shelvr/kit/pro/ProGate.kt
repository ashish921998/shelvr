package app.shelvr.kit.pro

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class ProGate(
    val placement: String,
    private val scope: CoroutineScope,
    private val funnel: PaywallFunnel,
    private val capture: (String, Map<String, Any>) -> Unit,
    private val classify: (Throwable) -> SaveFailure,
) {
    private val mutableOffered = MutableStateFlow(false)
    private val mutableFailed = MutableStateFlow(false)
    private val mutableBusy = MutableStateFlow(false)
    private var resume: (suspend () -> Unit)? = null
    private var blockedHere = false

    val offered: StateFlow<Boolean> = mutableOffered.asStateFlow()
    val failed: StateFlow<Boolean> = mutableFailed.asStateFlow()
    val busy: StateFlow<Boolean> = mutableBusy.asStateFlow()

    fun run(action: suspend () -> Unit, allowPurchase: Boolean = true) {
        if (mutableBusy.value || mutableOffered.value) return
        mutableBusy.value = true
        scope.launch {
            try {
                action()
                if (blockedHere) {
                    funnel.resume(placement)?.let {
                        blockedHere = false
                        capture("paywall_blocked_action_resumed", it)
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (allowPurchase && classify(error) == SaveFailure.PRO_REQUIRED) {
                    funnel.block(placement)
                    resume = action
                    blockedHere = true
                    mutableOffered.value = true
                } else {
                    mutableFailed.value = true
                }
            } finally {
                mutableBusy.value = false
            }
        }
    }

    fun askToPurchase(then: (suspend () -> Unit)? = null) {
        resume = then
        mutableOffered.value = true
    }

    fun confirmed() {
        val next = resume
        resume = null
        mutableOffered.value = false
        if (next != null) run(next, allowPurchase = false)
    }

    fun dismissed() {
        resume = null
        mutableOffered.value = false
    }

    fun acknowledgeFailure() {
        mutableFailed.value = false
    }
}
