package app.shelvr.kit.map

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MapSuggestionsTest {
    private fun place(id: String, name: String, city: String?, apple: String? = null) =
        MapPlace(MapPlace.Source.Saved(id), name, 0.0, 0.0, appleId = apple, city = city, kinds = listOf(PlaceKind.FOOD))

    @Test
    fun calendarSuggestionsPreferWantToGoInTheCity() {
        val saved = listOf(
            place("1", "Market", "Barcelona"),
            place("2", "Bar Marsella", " barcelona "),
            place("3", "Bar Marsella", "Barcelona"),
            place("4", "Belém Tower", "Lisbon"),
            place("5", "Casa Vicens", "Barcelona", apple = "cv"),
            place("6", "Sant Pau", "Barcelona"),
        )
        val visits = listOf(MapVisit("market"))
        assertEquals(listOf("Bar Marsella", "Casa Vicens", "Sant Pau"), MapPlace.suggestions(saved, visits, "Barcelona").map { it.name })
        assertEquals(listOf("Bar Marsella", "Market"), MapPlace.suggestions(saved.take(2), visits, "Barcelona").map { it.name })

        val branches = listOf(
            MapPlace(MapPlace.Source.Saved("7"), "Federal Café", 41.380, 2.170, city = "Barcelona", kinds = listOf(PlaceKind.COFFEE)),
            MapPlace(MapPlace.Source.Saved("8"), "Federal Café", 41.375, 2.160, city = "Barcelona", kinds = listOf(PlaceKind.COFFEE)),
        )
        val spot = listOf(MapVisit("federalcafe", "Federal Café", listOf(MapVisit.Spot(41.380, 2.170))))
        assertEquals(listOf(branches[1].id), MapPlace.suggestions(branches, spot, "Barcelona").map { it.id })

        val mixed = listOf(place("9", "Casa Vicens", "Barcelona", apple = "cv"), place("10", "Casa Vicens", "Barcelona"))
        assertEquals(listOf(mixed[0].id), MapPlace.suggestions(mixed, emptyList(), "Barcelona").map { it.id })
        assertEquals(listOf(mixed[1].id), MapPlace.suggestions(mixed.reversed(), emptyList(), "Barcelona").map { it.id })
        val chain = listOf(place("11", "Federal", "Barcelona", apple = "f1"), place("12", "Federal", "Barcelona", apple = "f2"))
        assertEquals(chain.map { it.id }, MapPlace.suggestions(chain, emptyList(), "Barcelona").map { it.id })

        assertTrue(MapPlace.suggestions(saved, visits, "Porto").isEmpty())
        assertTrue(MapPlace.suggestions(saved, visits, null).isEmpty())
    }
}
