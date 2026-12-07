package app.shelvr.kit.push

import org.junit.Assert.assertEquals
import org.junit.Test

class NotificationAccessTest {
    private fun access(
        enabled: Boolean = false,
        runtimePermission: Boolean = true,
        granted: Boolean = false,
        asked: Boolean = false,
        rationale: Boolean = false,
    ) = NotificationAccess.of(enabled, runtimePermission, granted, asked, rationale)

    @Test
    fun enabledNotificationsNeedNothing() {
        assertEquals(NotificationAccess.ALLOWED, access(enabled = true, granted = true, asked = true))
    }

    @Test
    fun anUndecidedPermissionIsRequested() {
        assertEquals(NotificationAccess.REQUESTABLE, access())
    }

    @Test
    fun oneDenialStillAllowsAnotherRequest() {
        assertEquals(NotificationAccess.REQUESTABLE, access(asked = true, rationale = true))
    }

    @Test
    fun aPermanentDenialFallsBackToSettings() {
        assertEquals(NotificationAccess.SETTINGS, access(asked = true, rationale = false))
    }

    @Test
    fun withoutARuntimePermissionOnlySettingsCanTurnThemOn() {
        assertEquals(NotificationAccess.SETTINGS, access(runtimePermission = false, granted = true))
    }

    @Test
    fun aGrantedPermissionWithNotificationsOffFallsBackToSettings() {
        assertEquals(NotificationAccess.SETTINGS, access(granted = true, asked = true))
    }
}
