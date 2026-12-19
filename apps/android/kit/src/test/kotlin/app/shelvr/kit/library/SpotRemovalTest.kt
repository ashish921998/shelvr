package app.shelvr.kit.library

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpotRemovalTest {
    private fun place(name: String, city: String? = null, lat: Double? = null, lng: Double? = null, appleId: String? = null) =
        EditablePlace(name, city, lat, lng, appleId)

    private fun stage(pin: EditablePlace) = SpotRemoval.stage(pin, emptyList())

    private fun kept(places: List<EditablePlace>, removing: List<EditablePlace>) =
        SpotRemoval.kept(places, removing.map { SpotRemoval.stage(it, places) })

    private val taco = place("Taco Bar", "Austin", 30.27, -97.74)
    private val cafe = place("Cafe", lat = 30.28, lng = -97.75, appleId = "apple-1")
    private val listed = listOf(taco, place("Cafe (renamed by Apple)", "Austin", 30.28, -97.75, "apple-1"), place("Bakery", "Austin"))

    private class Writes(var failures: Int = 0) {
        val saved = mutableListOf<Pair<List<EditablePlace>, String>>()

        fun record(places: List<EditablePlace>, version: String) {
            saved += places to version
            if (failures > 0) {
                failures--
                throw IllegalStateException("conflict")
            }
        }
    }

    @Test
    fun dropsOnlyTheRemovedSpotsInOrder() {
        assertEquals(listOf(listed[1], listed[2]), kept(listed, listOf(taco)))
        assertEquals(listOf(listed[0], listed[2]), kept(listed, listOf(cafe)))
        assertEquals(listed, kept(listed, listOf(place("Taco Bar", "Austin", 31.0, -97.74))))
    }

    @Test
    fun neverMatchesAnotherVenueByPointWhenEitherHasAnAppleId() {
        val bare = place("Uchi", lat = 1.0, lng = 2.0)
        val venue = place("Uchi", lat = 1.0, lng = 2.0, appleId = "venue")
        assertEquals(listOf(venue), kept(listOf(bare, venue), listOf(bare)))
        assertEquals(listOf(bare), kept(listOf(bare, venue), listOf(venue)))
    }

    @Test
    fun dropsTheRemovedSpotsUnpinnedLabelButNotAnotherBranch() {
        val joes = place("Joe's, Carmine St", lat = 40.73, lng = -74.0)
        val places = listOf(taco, place("taco bar, East Austin", "Austin"), place("Taco Barn"), joes, place("Joe's, Broadway"), place("Joe's, Carmine St"))
        assertEquals(listOf(places[2], places[4]), kept(places, listOf(taco, joes)))
    }

    @Test
    fun keepsAnotherCitysLabelWithTheSameArea() {
        val joes = place("Joe's, Broadway", "New York", 40.76, -73.98)
        val boston = place("Joe's, Broadway", "Boston")
        val newYork = place("Joe's, Broadway", "New York")
        assertEquals(listOf(boston), kept(listOf(joes, boston, newYork), listOf(joes)))
    }

    @Test
    fun keepsBranchLabelsAPinWithoutAnAreaCannotTellApart() {
        val joes = place("Joe's", "New York", 40.73, -74.0)
        val carmine = place("Joe's, Carmine St", "New York")
        val broadway = place("Joe's, Broadway, New York", "New York")
        val bare = place("Joe's", "New York")
        assertEquals(listOf(carmine, broadway), kept(listOf(joes, carmine, broadway, bare), listOf(joes)))
        assertTrue(kept(listOf(joes, carmine, bare), listOf(joes)).isEmpty())
    }

    @Test
    fun readsCitiesInLabels() {
        assertEquals(listOf(place("Taco Bar, Dallas")), kept(listOf(taco, place("Taco Bar, Dallas")), listOf(taco)))
        val places = listOf(taco, place("Taco Bar, Austin"), place("Taco Bar"))
        assertEquals(listOf(places[2]), kept(places, listOf(taco)))
        val alfama = listOf(place("Tigre, Alfama, Lisbon"), place("Tigre, Alfama, Porto"), place("Tigre, Baixa"))
        assertEquals(listOf(alfama[1], alfama[2]), kept(alfama, listOf(place("Tigre, Alfama", "Lisbon", 38.71, -9.13))))
        assertEquals(listOf(alfama[1], alfama[2]), kept(alfama, listOf(place("Tigre", "Lisbon", 38.72, -9.14))))
    }

    @Test
    fun writeRetriesOnceAgainstAFreshList() = runTest {
        val lists = listOf(SavePlaces("v1", true, listed), SavePlaces("v2", true, listed + place("Late")))
        var reads = 0
        val writes = Writes(failures = 1)
        assertTrue(SpotRemoval.write(listOf(stage(taco)), { lists[reads++] }) { places, version -> writes.record(places, version) })
        assertEquals(listOf("v1", "v2"), writes.saved.map { it.second })
        assertEquals(listOf("Cafe (renamed by Apple)", "Bakery", "Late"), writes.saved.last().first.map { it.name })
    }

    @Test
    fun writeReportsFailureAfterTwoAttemptsAndSkipsUnchangedOrBusyLists() = runTest {
        val writes = Writes(failures = 2)
        assertFalse(SpotRemoval.write(listOf(stage(taco)), { SavePlaces("v1", true, listed) }, writes::record))
        assertEquals(2, writes.saved.size)
        val idle = Writes()
        assertTrue(SpotRemoval.write(listOf(stage(place("Gone", lat = 0.0, lng = 0.0))), { SavePlaces("v1", true, listed) }, idle::record))
        assertFalse(SpotRemoval.write(listOf(stage(taco)), { SavePlaces("v1", false, listed) }, idle::record))
        assertFalse(SpotRemoval.write(listOf(stage(taco)), { null }, idle::record))
        assertTrue(idle.saved.isEmpty())
    }

    @Test
    fun writeStopsWhenCancelled() = runTest {
        var reads = 0
        val result = coroutineScope {
            async {
                SpotRemoval.write(listOf(stage(taco)), {
                    reads++
                    this@async.cancel()
                    throw CancellationException("cancelled")
                }) { _, _ -> }
            }
        }
        val outcome = runCatching { result.await() }
        assertTrue(outcome.exceptionOrNull() is CancellationException)
        assertEquals(1, reads)
    }

    @Test
    fun followsAPinThatGainsAnAppleIdButNotAnotherVenueAtThePoint() = runTest {
        val bare = place("Uchi", "Austin", 30.26, -97.75)
        val other = place("Uchi", "Austin", 30.26, -97.75, "venue-b")
        val staged = SpotRemoval.stage(bare, listOf(bare, other))
        val identified = place("Uchi", "Austin", 30.26, -97.75, "venue-a")
        assertTrue(SpotRemoval.samePin(identified, staged))
        assertFalse(SpotRemoval.samePin(other, staged))
        val writes = Writes()
        assertTrue(SpotRemoval.write(listOf(staged), { SavePlaces("v2", true, listOf(identified, other)) }, writes::record))
        assertEquals(listOf(listOf(other)), writes.saved.map { it.first })
    }
}
