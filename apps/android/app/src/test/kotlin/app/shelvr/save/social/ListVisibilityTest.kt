package app.shelvr.save.social

import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ListVisibilityTest {
    private val list = Rect(0f, 200f, 1080f, 2000f)

    @Test
    fun aHeadlineWhollyInsideTheListCounts() {
        assertTrue(headlineInside(Rect(48f, 400f, 900f, 520f), list))
        assertTrue(headlineInside(Rect(48f, 200f, 900f, 2000f), list))
    }

    @Test
    fun aHeadlineWithALineClippedAtTheTopDoesNotCount() {
        assertFalse(headlineInside(Rect(48f, 150f, 900f, 270f), list))
    }

    @Test
    fun aHeadlineWithALineClippedAtTheBottomDoesNotCount() {
        assertFalse(headlineInside(Rect(48f, 1940f, 900f, 2060f), list))
    }

    @Test
    fun aRowTallerThanTheListCountsWhenItsHeadlineIsInside() {
        assertTrue(headlineInside(Rect(48f, 1800f, 900f, 1920f), list))
        assertFalse(headlineInside(Rect(48f, 1800f, 900f, 1920f), Rect.Zero))
    }
}
