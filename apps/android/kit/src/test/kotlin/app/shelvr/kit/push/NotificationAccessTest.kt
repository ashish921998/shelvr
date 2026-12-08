package app.shelvr.kit.push

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationAccessTest {
    @Test
    fun enabledNotificationsAreAllowed() {
        assertEquals(NotificationAccess.ALLOWED, NotificationAccess.of(enabled = true, runtimePermission = true, granted = true))
        assertEquals(NotificationAccess.ALLOWED, NotificationAccess.of(enabled = true, runtimePermission = false, granted = true))
    }

    @Test
    fun anUngrantedRuntimePermissionCanAlwaysBeRequested() {
        assertEquals(NotificationAccess.REQUESTABLE, NotificationAccess.of(enabled = false, runtimePermission = true, granted = false))
    }

    @Test
    fun notificationsOffWithoutARequestToMakeGoToSettings() {
        assertEquals(NotificationAccess.SETTINGS, NotificationAccess.of(enabled = false, runtimePermission = true, granted = true))
        assertEquals(NotificationAccess.SETTINGS, NotificationAccess.of(enabled = false, runtimePermission = false, granted = true))
    }

    @Test
    fun settingsAreOfferedBesideTheRequestOnceTheAppHasAsked() {
        assertFalse(NotificationAccess.REQUESTABLE.offersSettings(asked = false))
        assertTrue(NotificationAccess.REQUESTABLE.offersSettings(asked = true))
        assertTrue(NotificationAccess.SETTINGS.offersSettings(asked = false))
        assertFalse(NotificationAccess.ALLOWED.offersSettings(asked = true))
    }
}
