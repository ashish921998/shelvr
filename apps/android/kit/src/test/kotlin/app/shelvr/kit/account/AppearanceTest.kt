package app.shelvr.kit.account

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppearanceTest {
    @Test
    fun readsTheKeysIosStores() {
        assertEquals(Appearance.SYSTEM, Appearance.stored("system"))
        assertEquals(Appearance.LIGHT, Appearance.stored("light"))
        assertEquals(Appearance.WARM_DARK, Appearance.stored("warmDark"))
    }

    @Test
    fun theRetiredNeutralDarkBecomesWarmDark() {
        assertEquals(Appearance.WARM_DARK, Appearance.stored("neutralDark"))
    }

    @Test
    fun aMissingOrUnknownChoiceFollowsTheDevice() {
        assertEquals(Appearance.SYSTEM, Appearance.stored(null))
        assertEquals(Appearance.SYSTEM, Appearance.stored("sepia"))
    }

    @Test
    fun onlySystemFollowsTheDeviceMode() {
        assertTrue(Appearance.SYSTEM.dark(systemDark = true))
        assertFalse(Appearance.SYSTEM.dark(systemDark = false))
        assertFalse(Appearance.LIGHT.dark(systemDark = true))
        assertTrue(Appearance.WARM_DARK.dark(systemDark = false))
    }
}
