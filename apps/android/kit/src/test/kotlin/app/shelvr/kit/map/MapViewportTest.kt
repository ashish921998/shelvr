package app.shelvr.kit.map

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MapViewportTest {
    private fun saved(name: String, lat: Double, lng: Double, city: String?) =
        MapPlace(MapPlace.Source.Saved(name), name, lat, lng, city = city)

    private val places = listOf(
        saved("a", 38.72, -9.14, "Lisbon"),
        saved("b", 38.70, -9.42, "Cascais"),
        saved("c", 48.86, 2.35, "Paris"),
        saved("d", 38.71, -9.13, ""),
    )

    @Test
    fun theCityTitleIsTheNearestSavedCityWithinFiftyKilometres() {
        assertEquals("Lisbon", MapViewport(38.72, -9.15, 13.0).city(places))
        assertEquals("Cascais", MapViewport(38.70, -9.40, 13.0).city(places))
        assertNull(MapViewport(45.0, -3.0, 13.0).city(places))
    }

    @Test
    fun aViewWiderThanACityHasNoCityTitle() {
        assertNull(MapViewport(38.72, -9.14, 8.9).city(places))
        assertEquals("Lisbon", MapViewport(38.72, -9.14, 9.0).city(places))
    }

    @Test
    fun boundsPadOnePlaceAndKeepBothSidesOfTheAntimeridian() {
        val one = requireNotNull(MapBounds.around(listOf(saved("a", 0.0, 0.0, null))))
        assertTrue(one.north - one.south > 0.012 && one.east - one.west > 0.012)
        val fiji = requireNotNull(MapBounds.around(listOf(saved("x", -16.8, 179.9, null), saved("y", -16.9, -179.9, null))))
        assertTrue(fiji.west > 179 && fiji.east < -179)
        assertNull(MapBounds.around(emptyList()))
    }

    @Test
    fun boundsNearThePolesStayInsideTheMapAndSouthOfTheirNorth() {
        val cases = listOf(
            listOf(saved("s", -89.9, 0.0, null)),
            listOf(saved("n", 89.9, 0.0, null)),
            listOf(saved("s", -90.0, 10.0, null), saved("n", 90.0, 10.0, null)),
            listOf(saved("edge", 84.999, 0.0, null)),
        )
        for (places in cases) {
            val bounds = requireNotNull(MapBounds.around(places))
            assertTrue("$bounds", bounds.south < bounds.north)
            assertTrue("$bounds", bounds.south >= -85.0 && bounds.north <= 85.0)
        }
    }
}
