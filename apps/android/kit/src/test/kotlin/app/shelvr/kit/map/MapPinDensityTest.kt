package app.shelvr.kit.map

import kotlin.math.PI
import kotlin.math.atan
import kotlin.math.exp
import org.junit.Assert.assertEquals
import org.junit.Test

class MapPinDensityTest {
    private val centre = MapPoint.WORLD / 2

    private fun place(id: String, x: Double, y: Double, saved: Boolean = true): MapPlace {
        val lng = x / MapPoint.WORLD * 360 - 180
        val lat = atan(exp(PI * (1 - 2 * y / MapPoint.WORLD))) * 360 / PI - 90
        val source = if (saved) MapPlace.Source.Saved(id) else MapPlace.Source.Discover(id)
        return MapPlace(source, id, lat, lng)
    }

    @Test
    fun zoomingInKeepsThePreviousPlaceAndRevealsItsNeighbors() {
        val first = place("First save", centre + 900, centre + 900)
        val next = place("Next save", centre + 3500, centre + 3700)
        val distant = place("Across town", centre + 9000, centre + 900)
        val places = listOf(first, next, distant)
        assertEquals(listOf(first, distant), MapPinDensity(128.0).representatives(places))
        assertEquals(places, MapPinDensity(32.0).representatives(places))
    }

    @Test
    fun overviewPrefersSavedPlacesAndKeepsCoincidentGroupMembers() {
        val suggestion = place("Suggestion", centre + 900, centre + 900, saved = false)
        val first = place("Saved bakery", centre + 1900, centre + 1900)
        val sameCoordinate = place("Saved café", centre + 1900, centre + 1900)
        val laterSave = place("Saved shop", centre + 2300, centre + 2300)
        assertEquals(
            listOf(first, sameCoordinate),
            MapPinDensity(128.0).representatives(listOf(suggestion, first, sameCoordinate, laterSave)),
        )
    }

    @Test
    fun aVisiblePlaceWinsAgainstOffscreenPlacesInTheSameCell() {
        val offscreen = place("Outside the viewport", centre + 900, centre + 900)
        val visible = place("On screen", centre + 1900, centre + 1900)
        val density = MapPinDensity(128.0)
        assertEquals(listOf(offscreen), density.representatives(listOf(offscreen, visible)))
        assertEquals(listOf(visible), density.representatives(listOf(offscreen, visible)) { it == visible })
    }

    @Test
    fun densityIsStableWhenTheSampleRotatesOrCrossesTheDateLine() {
        val delta = 127.73424 * 48
        val start = MapPoint(centre, centre)
        val horizontal = MapPinDensity.between(start, MapPoint(centre + delta, centre), 48.0)
        val vertical = MapPinDensity.between(start, MapPoint(centre, centre - delta), 48.0)
        val wrapped = MapPinDensity.between(MapPoint(MapPoint.WORLD - 320, centre), MapPoint(delta - 320, centre), 48.0)
        assertEquals(horizontal, vertical)
        assertEquals(horizontal, wrapped)
        assertEquals(horizontal, MapPinDensity(127.73424))
    }

    @Test
    fun aGoogleZoomLevelMapsToTheSameCellAsTheMapKitScale() {
        assertEquals(MapPinDensity(128.0), MapPinDensity.forGoogleZoom(13.0))
        assertEquals(MapPinDensity(32.0), MapPinDensity.forGoogleZoom(15.0))
    }
}
