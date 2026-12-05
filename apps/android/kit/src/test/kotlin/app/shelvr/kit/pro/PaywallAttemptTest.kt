package app.shelvr.kit.pro

import app.shelvr.kit.pro.PaywallAttempt.TrialEligibility as T
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PaywallAttemptTest {
    private val start = Instant.ofEpochSecond(1_000)

    @Test
    fun foldsTrialEligibilityLikeExpo() {
        assertEquals(T.UNKNOWN, T.folding(emptyList()))
        assertEquals(T.ELIGIBLE, T.folding(listOf(T.INELIGIBLE, T.ELIGIBLE)))
        assertEquals(T.NO_INTRO, T.folding(listOf(T.NO_INTRO, T.NO_INTRO)))
        assertEquals(T.INELIGIBLE, T.folding(listOf(T.NO_INTRO, T.INELIGIBLE)))
        assertEquals(T.UNKNOWN, T.folding(listOf(T.NO_INTRO, null)))
        assertEquals("no_intro", T.NO_INTRO.raw)
    }

    @Test
    fun requestCarriesOnlyPlacementAndIdAndFailureTimesFromRequest() {
        val attempt = PaywallAttempt("make_plan", now = start)
        assertEquals(listOf("paywall_attempt_id", "placement"), attempt.requested.keys.sorted())
        assertEquals(attempt.id.lowercase(), attempt.id)
        val failed = requireNotNull(attempt.failed("identity_not_ready", now = start.plusNanos(1_234_500_000)))
        assertEquals("identity_not_ready", failed["reason"])
        assertEquals(1235L, failed["duration_ms"])
        assertNull(attempt.failed("again"))
        assertNull(attempt.present("default", T.ELIGIBLE))
    }

    @Test
    fun outcomesSettleOnceAndTimeFromPresentation() {
        val attempt = PaywallAttempt("add", now = start)
        assertTrue(attempt.finish(PaywallAttempt.Outcome.CANCELLED).isEmpty())
        val started = requireNotNull(attempt.present("default", T.NO_INTRO, now = start.plusSeconds(2)))
        assertEquals("default", started["offering_id"])
        assertEquals("no_intro", started["trial_eligible"])
        assertNull(started["duration_ms"])
        val events = attempt.finish(PaywallAttempt.Outcome.PURCHASED, "annual", now = start.plusSeconds(5))
        assertEquals(listOf("paywall_shown", "paywall_purchase_completed"), events.map { it.first })
        assertNull(events[0].second["product_id"])
        assertEquals("annual", events[1].second["product_id"])
        assertEquals(3000L, events[1].second["duration_ms"])
        assertTrue(attempt.finish(PaywallAttempt.Outcome.CANCELLED).isEmpty())
        assertNull(attempt.failed("late"))
    }

    @Test
    fun presentationOmitsMissingContext() {
        val attempt = PaywallAttempt("retry", now = start)
        val started = requireNotNull(attempt.present(null, null, now = start))
        assertEquals(listOf("paywall_attempt_id", "placement"), started.keys.sorted())
        val cancelled = attempt.finish(PaywallAttempt.Outcome.CANCELLED, "annual", now = start)
        assertEquals("paywall_cancelled", cancelled[1].first)
        assertNull(cancelled[1].second["product_id"])
    }

    @Test
    fun entitlementActivatesOnFirstActiveStatusAfterAccess() {
        val funnel = PaywallFunnel()
        assertNull(funnel.observe("a", "none", start))
        assertNull(funnel.recordAccess(PaywallFunnel.Source.PURCHASE, now = start))
        assertNull(funnel.observe("a", "lapsed", start))
        val event = requireNotNull(funnel.observe("a", "trialing", start.plusSeconds(4)))
        assertEquals("trialing", event["status"])
        assertEquals("purchase", event["source"])
        assertEquals(4000L, event["delay_ms"])
        assertNull(funnel.observe("a", "trialing"))
        assertNull(funnel.recordAccess(PaywallFunnel.Source.RESTORE, unlessActive = true))
        val immediate = requireNotNull(funnel.recordAccess(PaywallFunnel.Source.RESTORE))
        assertEquals("trialing", immediate["status"])
        assertEquals(0L, immediate["delay_ms"])
    }

    @Test
    fun accessBeforeTheFirstPlanReadStillActivates() {
        val funnel = PaywallFunnel()
        funnel.recordAccess(PaywallFunnel.Source.PURCHASE, now = start)
        assertEquals("purchase", funnel.observe("a", "trialing", start)?.get("source"))
    }

    @Test
    fun accountChangeDropsPendingAccess() {
        val funnel = PaywallFunnel()
        funnel.observe("a", null, start)
        funnel.recordAccess(PaywallFunnel.Source.PURCHASE, now = start)
        assertNull(funnel.observe("b", "pro", start))
    }

    @Test
    fun blockedActionResumesWithinThirtyMinutesForTheSamePlacement() {
        val funnel = PaywallFunnel()
        funnel.block("make_plan", start)
        assertNull(funnel.resume("plan_trip", start))
        funnel.recordAccess(PaywallFunnel.Source.PURCHASE, now = start)
        val event = requireNotNull(funnel.resume("make_plan", start.plusSeconds(60)))
        assertEquals(60_000L, event["delay_ms"])
        assertEquals(true, event["purchased_since_block"])
        assertNull(funnel.resume("make_plan", start))
        funnel.block("passport", start)
        assertNull(funnel.resume("passport", start.plusSeconds(30 * 60 + 1)))
        funnel.block("passport", start)
        assertNull(funnel.resume("passport", start))
        funnel.observe("a", "pro", start)
        funnel.block("passport", start)
        val unpaid = requireNotNull(funnel.resume("passport", start))
        assertEquals(false, unpaid["purchased_since_block"])
    }

    @Test
    fun resetForgetsTheSignedOutAccount() {
        val funnel = PaywallFunnel()
        funnel.observe("a", "pro", start)
        funnel.reset()
        assertNull(funnel.recordAccess(PaywallFunnel.Source.PURCHASE, now = start))
        val event = requireNotNull(funnel.observe("b", "trialing", start.plusSeconds(2)))
        assertEquals(2_000L, event["delay_ms"])
    }
}
