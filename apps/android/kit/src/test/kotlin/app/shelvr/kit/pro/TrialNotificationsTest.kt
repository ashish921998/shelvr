package app.shelvr.kit.pro

import app.shelvr.kit.pro.TrialNotification.Kind
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TrialNotificationsTest {
    @Test
    fun aReminderIsDeliveredOnlyToTheAccountThatScheduledItWhileItIsSignedIn() {
        assertTrue(TrialNotification.mayDeliver("a", "a", "a"))
        assertFalse(TrialNotification.mayDeliver("a", "a", "b"))
        assertFalse(TrialNotification.mayDeliver("b", "a", "b"))
        assertFalse(TrialNotification.mayDeliver("a", "b", "b"))
        assertFalse(TrialNotification.mayDeliver(null, null, "a"))
    }

    @Test
    fun reminderPreferencesAffectEngagementButKeepBillingWarnings() {
        val zone = ZoneId.of("America/Los_Angeles")
        val end = ZonedDateTime.of(2026, 11, 3, 18, 0, 0, 0, zone).toInstant()
        val now = end.minusSeconds(8 * 86_400L)
        val billing = TrialNotification.schedule(end, now, nudges = false, zone = zone)
        assertEquals(listOf(Kind.ENDING, Kind.LAST_DAY), billing.map { it.kind })
        assertTrue(billing[0].date <= end.minusSeconds(2 * 86_400L))
        val all = TrialNotification.schedule(end, now, nudges = true, zone = zone)
        assertEquals(listOf(Kind.ENDING, Kind.LAST_DAY, Kind.DAY_ONE, Kind.DAY_THREE), all.map { it.kind })
        assertTrue(TrialNotification.schedule(end, end, nudges = true, zone = zone).isEmpty())
    }

    @Test
    fun overnightLastDayWarningNeverMovesPastTheRenewalCutoff() {
        val zone = ZoneId.of("UTC")
        val end = ZonedDateTime.of(2026, 6, 4, 7, 0, 0, 0, zone).toInstant()
        val result = TrialNotification.schedule(end, end.minusSeconds(8 * 86_400L), nudges = true, zone = zone)
        assertFalse(Kind.LAST_DAY in result.map { it.kind })
        assertTrue(result.filter { it.kind == Kind.DAY_ONE || it.kind == Kind.DAY_THREE }.all { it.date.atZone(zone).hour == 10 })
    }

    @Test
    fun theFirstLoadedTrialCanOfferTheLibraryPermissionPrimer() {
        assertTrue(TrialNotification.shouldArmPrimer(null, null, "fixture", "trialing"))
        assertTrue(TrialNotification.shouldArmPrimer("fixture", null, "fixture", "trialing"))
        assertTrue(TrialNotification.shouldArmPrimer("fixture", "none", "fixture", "trialing"))
        assertFalse(TrialNotification.shouldArmPrimer("fixture", "trialing", "fixture", "trialing"))
        assertFalse(TrialNotification.shouldArmPrimer(null, null, "fixture", null))
    }

    @Test
    fun trialObservationRestartsWhenAFailedSignOutRestoresTheSameAccount() {
        val generation = 7L
        val original = TrialNotification.ObserverSession(generation, "fixture")
        val unavailable = TrialNotification.ObserverSession(generation, null)
        val restored = TrialNotification.ObserverSession(generation, "fixture")
        assertNotEquals(original, unavailable)
        assertNotEquals(unavailable, restored)
        assertEquals(original, restored)
        assertTrue(original.canContinue(generation, null))
        assertTrue(original.canContinue(generation, "fixture"))
        assertFalse(unavailable.canContinue(generation, "fixture"))
        assertFalse(original.canContinue(generation, "another"))
        assertFalse(original.canContinue(generation + 1, "fixture"))
    }

    @Test
    fun trialWarningsDoNotWaitForTheNudgePreference() {
        val zone = ZoneId.of("UTC")
        val now = Instant.parse("2026-09-10T17:00:00Z")
        val expiration = Instant.parse("2026-09-17T17:00:00Z")
        val warnings = TrialNotification.schedule(expiration, now, nudges = null, zone = zone)
        assertEquals(listOf(Kind.ENDING, Kind.LAST_DAY), warnings.map { it.kind })
        assertEquals(warnings, TrialNotification.schedule(expiration, now, nudges = false, zone = zone))
    }

    @Test
    fun notificationIdsAndRoutesMatchTheIosApp() {
        assertEquals(
            listOf("shelvr.trial-ending", "shelvr.trial-last-day", "shelvr.trial-day-1", "shelvr.trial-day-3"),
            Kind.entries.map { it.id },
        )
        assertEquals(listOf("trial_reminder", "trial_reminder", "trial_nudge", "trial_nudge"), Kind.entries.map { it.analyticsKind })
    }
}
