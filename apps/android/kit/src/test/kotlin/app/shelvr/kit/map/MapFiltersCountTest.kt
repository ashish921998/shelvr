package app.shelvr.kit.map

import org.junit.Assert.assertEquals
import org.junit.Test

class MapFiltersCountTest {
    @Test
    fun countsKindsAndVisitStatus() {
        assertEquals(0, MapFilters().activeCount)
        assertEquals(2, MapFilters(kinds = setOf(PlaceKind.FOOD, PlaceKind.COFFEE)).activeCount)
        assertEquals(2, MapFilters(went = WentFilter.WANT, kinds = setOf(PlaceKind.FOOD)).activeCount)
        assertEquals(0, MapFilters(search = "tea").activeCount)
    }

    @Test
    fun sceneWithoutVisitsIgnoresRequestedWentAndCountsKinds() {
        val food = MapPlace(MapPlace.Source.Saved("a"), "A", 0.0, 0.0, kinds = listOf(PlaceKind.FOOD))
        val both = MapPlace(MapPlace.Source.Saved("b"), "B", 1.0, 1.0, kinds = listOf(PlaceKind.FOOD, PlaceKind.COFFEE))
        val scene = MapScene(listOf(food, both), emptyList(), emptyList(), MapFilters(went = WentFilter.WENT))
        assertEquals(0, scene.filters.activeCount)
        assertEquals(mapOf(PlaceKind.FOOD to 2, PlaceKind.COFFEE to 1), scene.chipCounts)
    }
}
