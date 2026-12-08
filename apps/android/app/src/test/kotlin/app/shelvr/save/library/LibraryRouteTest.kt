package app.shelvr.save.library

import app.shelvr.kit.links.AppLink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LibraryRouteTest {
    private fun parse(route: String): LibraryRoute? = AppLink.parse(route)?.let(LibraryRoute::from)

    @Test
    fun listRoutesSurviveTheShellsSavedRoute() {
        for (route in listOf(LibraryRoute.Saves, LibraryRoute.Review, LibraryRoute.Cities)) {
            assertEquals(route, parse(route.link))
        }
    }

    @Test
    fun readsTheExpoRoutesForTheSameScreens() {
        assertEquals(LibraryRoute.Saves, parse("/saves"))
        assertEquals(LibraryRoute.Review, parse("/saves?filter=unplaced"))
        assertEquals(LibraryRoute.Cities, parse("/cities"))
        assertEquals(LibraryRoute.Item("k17abc"), parse("shelvr://item/k17abc"))
        assertEquals(LibraryRoute.Item("k17abc", from = "home"), parse("/item/k17abc?from=home"))
        assertEquals(LibraryRoute.EditPlaces("k17abc"), parse("/edit-save-places?itemId=k17abc"))
    }

    @Test
    fun leavesOtherScreensAlone() {
        assertNull(parse("/cities?tab=trips"))
        assertNull(parse("/cities/Paris"))
        assertNull(parse("/item"))
        assertNull(parse("/edit-save-places"))
        assertNull(parse("/edit-save-places?itemId="))
        assertNull(parse("/city/Paris"))
    }
}
