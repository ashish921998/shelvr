package app.shelvr.kit.library

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class LibraryBrowseTest {
    private fun save(id: String, title: String? = null, cities: List<String>? = null, status: String = "ready") =
        LibrarySave(id = id, creationTime = 0.0, title = title, cities = cities, status = status)

    private fun ids(saves: List<LibrarySave>) = saves.map { it.id }

    @Test
    fun rankingPutsTheExactTitleThenTitlePrefixesFirstAndKeepsTheRestInOrder() {
        val saves = listOf(
            save("a", "Best cafés in Lisbon"),
            save("b", "Café  Lisboa"),
            save("c", null),
            save("d", "CAFE"),
            save("e", "cafeteria guide"),
            save("f", "Rooftop café"),
        )
        assertEquals(listOf("d", "b", "e", "a", "c", "f"), ids(LibraryBrowse.ranked(saves, "  café ")))
        assertEquals(listOf("b", "a", "c", "d", "e", "f"), ids(LibraryBrowse.ranked(saves, "Cafe LISBOA")))
        assertSame(saves, LibraryBrowse.ranked(saves, "   "))
    }

    @Test
    fun rankingFoldsCaseFullySoStrasseMatchesStrasse() {
        val saves = listOf(save("a", "Strassenfest"), save("b", "Straße"), save("c", "Hauptstraße"))
        assertEquals(listOf("b", "a", "c"), ids(LibraryBrowse.ranked(saves, "strasse")))
        assertEquals(listOf("b", "a", "c"), ids(LibraryBrowse.ranked(saves, "STRASSE")))
        val capital = listOf(save("a", "Strassenfest"), save("b", "STRA\u1E9EE"))
        assertEquals(listOf("b", "a"), ids(LibraryBrowse.ranked(capital, "strasse")))
    }

    @Test
    fun rankingFoldsTheLettersTheBackendFolds() {
        val polish = listOf(save("a", "Lodz market"), save("b", "Łódź"))
        assertEquals(listOf("b", "a"), ids(LibraryBrowse.ranked(polish, "lodz")))
        val greek = listOf(save("a", "Athens guide"), save("b", "ΟΣΛΟ"))
        assertEquals(listOf("b", "a"), ids(LibraryBrowse.ranked(greek, "οσ")))
    }

    @Test
    fun rankingTreatsNoBreakSpacesAsSpaces() {
        val saves = listOf(save("a", "Cafe Lisboa Norte"), save("b", "Cafe\u00A0Lisboa"))
        assertEquals(listOf("b", "a"), ids(LibraryBrowse.ranked(saves, "cafe lisboa")))
    }

    @Test
    fun inCityMatchesTheCityIgnoringCaseAndSpacing() {
        val saves = listOf(save("a", cities = listOf("New  York")), save("b", cities = listOf("Lisbon")), save("c"))
        assertEquals(listOf("a"), ids(LibraryBrowse.inCity(saves, "new york")))
        assertEquals(saves, LibraryBrowse.inCity(saves, null))
        assertEquals(emptyList<String>(), ids(LibraryBrowse.inCity(saves, "Paris")))
    }

    @Test
    fun cityChipsListEachCityOnceAndKeepTheSelectedSpelling() {
        val saves = listOf(
            save("a", cities = listOf("Lisbon", "Porto")),
            save("b", cities = listOf("lisbon")),
            save("c", cities = listOf("PORTO", "Madrid")),
        )
        assertEquals(listOf("Lisbon", "Porto", "Madrid"), LibraryBrowse.cityChips(saves, null))
        assertEquals(listOf("Lisbon", "porto", "Madrid"), LibraryBrowse.cityChips(saves, "porto"))
        assertEquals(listOf("Lisbon", "Porto", "Madrid", "Paris"), LibraryBrowse.cityChips(saves, "Paris"))
        assertEquals(listOf("Paris"), LibraryBrowse.cityChips(emptyList(), "Paris"))
    }

    @Test
    fun browsingUsesTheLoadedCityOrFallsBackToPlacedRecents() {
        val recents = listOf(save("a", cities = listOf("Lisbon")), save("b", status = "failed", cities = listOf("Lisbon")), save("c"))
        val loaded = "Lisbon" to listOf(save("z", cities = listOf("Lisbon")))
        assertEquals(listOf("z"), ids(LibraryBrowse.browsed(recents, "Lisbon", loaded)))
        assertEquals(listOf("a"), ids(LibraryBrowse.browsed(recents, "Lisbon", "Porto" to emptyList())))
        assertEquals(listOf("a"), ids(LibraryBrowse.browsed(recents, null, loaded)))
    }
}
