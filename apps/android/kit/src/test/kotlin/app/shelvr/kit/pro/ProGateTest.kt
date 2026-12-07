package app.shelvr.kit.pro

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ProGateTest {
    private class ServerError(val code: String) : Exception(code)

    private val scope = TestScope()
    private val funnel = PaywallFunnel()
    private val events = mutableListOf<Pair<String, Map<String, Any>>>()
    private val gate = ProGate("make_plan", scope, funnel, { name, properties -> events += name to properties }) {
        SaveFailure.fromCode((it as? ServerError)?.code)
    }

    @Test
    fun proRequiredOpensThePaywallAndResumesTheActionOnceAfterPurchase() {
        var calls = 0
        var entitled = false
        gate.run({
            calls += 1
            if (!entitled) throw ServerError("pro_required")
        })
        scope.runCurrent()
        assertTrue(gate.offered.value)
        assertFalse(gate.failed.value)
        funnel.recordAccess(PaywallFunnel.Source.PURCHASE)
        entitled = true
        gate.confirmed()
        scope.runCurrent()
        assertEquals(2, calls)
        assertFalse(gate.offered.value)
        assertEquals(listOf("paywall_blocked_action_resumed"), events.map { it.first })
        assertEquals(true, events.single().second["purchased_since_block"])
    }

    @Test
    fun aResumedActionThatStillNeedsProFailsInsteadOfLooping() {
        gate.run({ throw ServerError("pro_required") })
        scope.runCurrent()
        gate.confirmed()
        scope.runCurrent()
        assertFalse(gate.offered.value)
        assertTrue(gate.failed.value)
        gate.acknowledgeFailure()
        assertFalse(gate.failed.value)
    }

    @Test
    fun otherFailuresShowAnErrorAndNeverThePaywall() {
        gate.run({ throw ServerError("rate_limited") })
        scope.runCurrent()
        assertFalse(gate.offered.value)
        assertTrue(gate.failed.value)
    }

    @Test
    fun dismissingThePaywallDropsThePendingAction() {
        var calls = 0
        gate.run({
            calls += 1
            throw ServerError("pro_required")
        })
        scope.runCurrent()
        gate.dismissed()
        gate.confirmed()
        scope.runCurrent()
        assertEquals(1, calls)
        assertTrue(events.isEmpty())
    }

    @Test
    fun aSecondRunWhileBusyOrOfferingIsIgnored() {
        var calls = 0
        gate.askToPurchase()
        gate.run({ calls += 1 })
        scope.runCurrent()
        assertEquals(0, calls)
        gate.dismissed()
        gate.run({ calls += 1 })
        gate.run({ calls += 1 })
        scope.runCurrent()
        assertEquals(1, calls)
    }

    @Test
    fun askingToPurchaseThenRunsTheGivenActionAfterConfirmation() {
        var calls = 0
        gate.askToPurchase { calls += 1 }
        assertTrue(gate.offered.value)
        gate.confirmed()
        scope.runCurrent()
        assertEquals(1, calls)
    }
}
