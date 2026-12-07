package app.shelvr.save.social

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ListVisibilityTest {
    @Test
    fun aRowCountsWhenItsTopAndHeadlineAreOnScreen() {
        assertTrue(headlineShown(offset = 100, size = 160, headline = 120, end = 1000))
        assertTrue(headlineShown(offset = 880, size = 160, headline = 120, end = 1000))
        assertFalse(headlineShown(offset = 881, size = 160, headline = 120, end = 1000))
        assertFalse(headlineShown(offset = 999, size = 160, headline = 120, end = 1000))
        assertFalse(headlineShown(offset = -1, size = 160, headline = 120, end = 1000))
    }

    @Test
    fun aRowTallerThanTheScreenCountsOnlyWithItsTopShowing() {
        assertFalse(headlineShown(offset = -230, size = 350, headline = 120, end = 200))
        assertTrue(headlineShown(offset = 0, size = 350, headline = 120, end = 200))
    }
}
