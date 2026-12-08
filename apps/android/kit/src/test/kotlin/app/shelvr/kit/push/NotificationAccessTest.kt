package app.shelvr.kit.push

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationAccessTest {
    private fun access(
        history: PermissionHistory = PermissionHistory(),
        rationale: Boolean = false,
        enabled: Boolean = false,
        runtimePermission: Boolean = true,
        granted: Boolean = false,
    ) = NotificationAccess.of(enabled, runtimePermission, granted, rationale, history)

    private fun PermissionHistory.answer(
        rationaleBefore: Boolean,
        rationaleAfter: Boolean,
        tookMillis: Long = 2_000,
        granted: Boolean = false,
    ) = answered(granted, PermissionRequest(rationaleBefore, startedAt = 10_000), rationaleAfter, now = 10_000 + tookMillis)

    private fun PermissionHistory.dismissed() = answer(rationaleBefore = false, rationaleAfter = false)

    private fun PermissionHistory.firstDenial() = answer(rationaleBefore = false, rationaleAfter = true)

    private fun PermissionHistory.secondDenial() = answer(rationaleBefore = true, rationaleAfter = false)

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
        assertEquals(NotificationAccess.REQUESTABLE, access(PermissionHistory().firstDenial(), rationale = true))
    }

    @Test
    fun aSecondDenialFallsBackToSettings() {
        assertEquals(NotificationAccess.SETTINGS, access(PermissionHistory().firstDenial().secondDenial()))
    }

    @Test
    fun aDenialInOnboardingThenOneInSettingsFallsBackToSettings() {
        val onboarding = PermissionHistory().firstDenial()
        assertEquals(NotificationAccess.REQUESTABLE, access(onboarding, rationale = true))
        assertEquals(NotificationAccess.SETTINGS, access(onboarding.secondDenial()))
    }

    @Test
    fun aDenialFasterThanAnyDialogIsPermanent() {
        val instant = PermissionHistory().answer(rationaleBefore = false, rationaleAfter = false, tookMillis = 40)
        assertTrue(instant.permanentlyDenied)
        assertEquals(NotificationAccess.SETTINGS, access(instant))
    }

    @Test
    fun aSlowDismissalIsNotTakenForAnInstantDenial() {
        val dismissed = PermissionHistory().answer(rationaleBefore = false, rationaleAfter = false, tookMillis = PermissionHistory.INSTANT_DENIAL_MILLIS)
        assertFalse(dismissed.permanentlyDenied)
    }

    @Test
    fun aDismissalAfterAPermanentDenialKeepsSettings() {
        assertEquals(NotificationAccess.SETTINGS, access(PermissionHistory().secondDenial().dismissed()))
    }

    @Test
    fun aResultWithoutItsRequestChangesNothing() {
        assertEquals(PermissionHistory(), PermissionHistory().answered(false, null, rationaleAfter = false, now = 0))
    }

    @Test
    fun aGrantClearsAPermanentDenial() {
        val permanent = PermissionHistory().secondDenial()
        assertEquals(PermissionHistory(), permanent.answer(rationaleBefore = false, rationaleAfter = false, granted = true))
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
