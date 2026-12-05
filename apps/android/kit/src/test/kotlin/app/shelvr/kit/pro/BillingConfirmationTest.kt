package app.shelvr.kit.pro

import app.shelvr.kit.pro.BillingConfirmation.State
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class BillingConfirmationTest {
    @Test
    fun latePurchaseResponsesCannotResumeASignedOutOrDifferentAccount() = runTest {
        val initial = BillingAccount(1, "a")
        for (replacement in listOf(null, BillingAccount(2, "a"), BillingAccount(1, "b"))) {
            val confirmation = BillingConfirmation()
            var current: BillingAccount? = initial
            var resumed = 0
            confirmation.sync(initial, { current }, {
                yield()
                current = replacement
                true
            }, { resumed += 1 })?.invoke()
            assertEquals(0, resumed)
            assertEquals(State.IDLE, confirmation.state.value)
        }
    }

    @Test
    fun purchaseAndRestoreCallbacksConfirmAtMostOnceInTheSameSession() = runTest {
        val account = BillingAccount(1, "member")
        val gate = BillingConfirmation()
        var requests = 0
        var resumed = 0
        gate.sync(account, { account }, {
            requests += 1
            gate.sync(account, { account }, { requests += 1; true }, { resumed += 1 })?.invoke()
            true
        }, { resumed += 1 })?.invoke()
        gate.sync(account, { account }, { requests += 1; true }, { resumed += 1 })?.invoke()
        assertEquals(1, requests)
        assertEquals(1, resumed)
        assertEquals(State.CONFIRMED, gate.state.value)
    }

    @Test
    fun inactiveServerEntitlementAllowsRetryWithoutPrematureConfirmation() = runTest {
        val account = BillingAccount(1, "member")
        val gate = BillingConfirmation()
        var resumed = 0
        gate.sync(account, { account }, { false }, { resumed += 1 })?.invoke()
        assertEquals(State.FAILED, gate.state.value)
        assertEquals(0, resumed)
        gate.sync(account, { account }, { true }, { resumed += 1 })?.invoke()
        assertEquals(State.CONFIRMED, gate.state.value)
        assertEquals(1, resumed)
    }

    @Test
    fun startingConfirmationLocksTheSheetBeforeTheServerTaskRuns() = runTest {
        val account = BillingAccount(1, "member")
        val gate = BillingConfirmation()
        var current: BillingAccount? = account
        var calls = 0
        val task = gate.sync(account, { current }, { calls += 1; true }, { fail("A signed-out account cannot complete a purchase handoff") })
        assertEquals(State.SYNCING, gate.state.value)
        current = null
        task?.invoke()
        assertEquals(0, calls)
        assertEquals(State.IDLE, gate.state.value)
    }

    @Test
    fun aFailedServerCallCanBeRetried() = runTest {
        val account = BillingAccount(1, "member")
        val gate = BillingConfirmation()
        gate.sync(account, { account }, { error("offline") }, {})?.invoke()
        assertEquals(State.FAILED, gate.state.value)
    }

    @Test
    fun eligibleYearlyProductsAreReadEvenWhenThereIsNoSeparateAlternateOffering() = runTest {
        val ids = listOf("weekly", "annual")
        val lookups = mutableListOf<List<String>>()
        val result = PaywallEligibility.check(ids, hasAlternate = false) { products ->
            lookups += products
            mapOf("annual" to PaywallEligibility.Status.ELIGIBLE, "weekly" to PaywallEligibility.Status.UNKNOWN)
        }
        assertEquals(listOf(ids), lookups)
        assertEquals(setOf("annual"), result.eligible)
        assertFalse(result.useAlternate)
        val fallback = PaywallEligibility.check(ids, true) { mapOf("annual" to PaywallEligibility.Status.INELIGIBLE) }
        assertTrue(fallback.useAlternate)
        val uncertain = PaywallEligibility.check(ids, true) { mapOf("annual" to PaywallEligibility.Status.UNKNOWN) }
        assertFalse(uncertain.useAlternate)
    }
}
