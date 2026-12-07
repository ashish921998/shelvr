package app.shelvr.save.social

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MostlyShownTest {
    @Test
    fun aRowCountsOnlyWhenItIsWhollyOnScreen() {
        assertTrue(mostlyShown(offset = 100, size = 80, end = 1000))
        assertFalse(mostlyShown(offset = 990, size = 80, end = 1000))
        assertFalse(mostlyShown(offset = -10, size = 80, end = 1000))
        assertFalse(mostlyShown(offset = 999, size = 80, end = 1000))
    }

    @Test
    fun aRowTallerThanTheScreenCountsWhenItFillsHalfOfIt() {
        assertTrue(mostlyShown(offset = -500, size = 2000, end = 1000))
        assertFalse(mostlyShown(offset = 600, size = 2000, end = 1000))
    }
}
