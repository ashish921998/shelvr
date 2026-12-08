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
    ) = NotificationAccess.of(enabled, runtimePermission, granted, rationale, history)

    private fun PermissionHistory.dismissed() = answered(granted = false, rationaleBefore = false, rationaleAfter = false)

    private fun PermissionHistory.denied(rationaleBefore: Boolean, rationaleAfter: Boolean) =
        answered(granted = false, rationaleBefore = rationaleBefore, rationaleAfter = rationaleAfter)

    @Test
    fun enabledNotificationsNeedNothing() {
        assertEquals(NotificationAccess.ALLOWED, access(enabled = true, granted = true))
    }

    @Test
    fun anUndecidedPermissionIsRequested() {
        assertEquals(NotificationAccess.REQUESTABLE, access())
    }

    @Test
    fun dismissingThePromptTwiceStillAllowsAnotherRequest() {
        assertEquals(NotificationAccess.REQUESTABLE, access(PermissionHistory().dismissed().dismissed()))
    }

    @Test
    fun oneDenialStillAllowsAnotherRequest() {
        val denied = PermissionHistory().denied(rationaleBefore = false, rationaleAfter = true)
        assertEquals(NotificationAccess.REQUESTABLE, access(denied, rationale = true))
    }

    @Test
    fun aSecondDenialFallsBackToSettings() {
        val twice = PermissionHistory()
            .denied(rationaleBefore = false, rationaleAfter = true)
            .denied(rationaleBefore = true, rationaleAfter = false)
        assertEquals(NotificationAccess.SETTINGS, access(twice))
    }

    @Test
    fun aDismissalAfterAPermanentDenialKeepsSettings() {
        val permanent = PermissionHistory().denied(rationaleBefore = true, rationaleAfter = false)
        assertEquals(NotificationAccess.SETTINGS, access(permanent.dismissed()))
    }

    @Test
    fun aGrantClearsAPermanentDenial() {
        val permanent = PermissionHistory().denied(rationaleBefore = true, rationaleAfter = false)
        assertEquals(PermissionHistory(), permanent.answered(granted = true, rationaleBefore = false, rationaleAfter = false))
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
