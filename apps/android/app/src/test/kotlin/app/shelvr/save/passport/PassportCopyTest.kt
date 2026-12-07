package app.shelvr.save.passport

import app.shelvr.kit.passport.PassportBadge
import app.shelvr.kit.passport.StampCity
import org.junit.Assert.assertEquals
import org.junit.Test

class PassportCopyTest {
    @Test
    fun everyStampCityAndBadgeHasItsCopy() {
        assertEquals(StampCity.catalog.map { it.id }.toSet(), PassportCopy.cities.keys)
        assertEquals(PassportBadge.all.map { it.id }.toSet(), PassportCopy.badges.keys)
    }
}
