package app.shelvr.kit.push

import org.junit.Assert.assertEquals
import org.junit.Test

class NotificationAccessTest {
    private fun access(
        history: PermissionHistory = PermissionHistory(),
        rationale: Boolean = false,
        enabled: Boolean = false,
        runtimePermission: Boolean = true,
        granted: Boolean = false,
    ) = NotificationAccess.of(enabled, runtimePermission, granted, rationale, history.observe(rationale))

    @Test
    fun enabledNotificationsNeedNothing() {
        assertEquals(NotificationAccess.ALLOWED, access(enabled = true, granted = true))
    }

    @Test
    fun anUndecidedPermissionIsRequested() {
        assertEquals(NotificationAccess.REQUESTABLE, access())
    }

    @Test
    fun dismissingTheFirstPromptStillAllowsAnotherRequest() {
        val dismissed = PermissionHistory().denied(rationale = false)
        assertEquals(NotificationAccess.REQUESTABLE, access(dismissed))
    }

    @Test
    fun oneDenialStillAllowsAnotherRequest() {
        val denied = PermissionHistory().denied(rationale = true)
        assertEquals(NotificationAccess.REQUESTABLE, access(denied, rationale = true))
    }

    @Test
    fun aSecondDenialFallsBackToSettings() {
        val twice = PermissionHistory().denied(rationale = true).denied(rationale = false)
        assertEquals(NotificationAccess.SETTINGS, access(twice))
    }

    @Test
    fun aRationaleSeenOnASettingsVisitMarksTheNextDenialPermanent() {
        val seen = PermissionHistory().observe(rationale = true)
        assertEquals(NotificationAccess.SETTINGS, access(seen.denied(rationale = false)))
    }

    @Test
    fun twoUnexplainedDenialsFallBackToSettings() {
        val twice = PermissionHistory().denied(rationale = false).denied(rationale = false)
        assertEquals(NotificationAccess.SETTINGS, access(twice))
    }

    @Test
    fun withoutARuntimePermissionOnlySettingsCanTurnThemOn() {
        assertEquals(NotificationAccess.SETTINGS, access(runtimePermission = false, granted = true))
    }

    @Test
    fun aGrantedPermissionWithNotificationsOffFallsBackToSettings() {
        assertEquals(NotificationAccess.SETTINGS, access(granted = true))
    }
}
