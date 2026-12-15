package app.shelvr.kit.city

import app.shelvr.kit.map.Text
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CityPlaceTest {
    @Test
    fun cityGroupsNearbyRepeatedNamesAndAppleAliasesButKeepsDistinctVenues() {
        val saves = decode<List<CitySave>>(
            """
            [{"_id":"save","_creationTime":0,"status":"ready","placePins":[
              {"name":"Café","lat":1,"lng":1},{"name":"Cafe","lat":1,"lng":1.001,"appleId":"a"},
              {"name":"Side door","lat":1,"lng":1,"appleId":"a"},{"name":"Side Door","lat":1,"lng":1},
              {"name":"Cafe","lat":1,"lng":1.001,"appleId":"b"},{"name":"Cafe","lat":2,"lng":2}
            ]}]
            """,
        )
        val pins = CityPlace.pins(saves)
        assertEquals(listOf("Café", "Cafe", "Cafe"), pins.map { it.name })
        assertEquals(listOf("a", "b", null), pins.map { it.appleId })
    }

    @Test
    fun secondarySourceSaveIsReachableAfterVenueMerging() {
        val saves = decode<List<CitySave>>(
            """
            [{"_id":"a","_creationTime":0,"status":"ready","placePins":[{"name":"Cafe","lat":1,"lng":1}]},
             {"_id":"b","_creationTime":0,"status":"ready","placePins":[{"name":"Cafe","lat":1,"lng":1}]}]
            """,
        )
        val pins = CityPlace.pins(saves)
        assertEquals(listOf("a"), pins.map { it.itemId })
        assertEquals(listOf("b"), CityPlace.remainingSaves(saves, pins).map { it.id })
    }

    @Test
    fun cityMapCardIncludesVisitedOutliersAndKeepsPinsInsideTheFrame() {
        val pins = listOf(40.0 to -72.0, 40.002 to -72.0, 40.004 to -72.0, 43.0 to -74.0).mapIndexed { i, (lat, lng) ->
            CityPlace("$i", "$i", lat, lng)
        }
        assertEquals(3, CityPlace.cardPoints(pins, emptySet(), 200.0, 300.0).size)
        val marked = CityPlace.cardPoints(pins, setOf(pins[3]), 200.0, 300.0)
        assertEquals(pins[3], marked.first().pin)
        assertEquals(4, marked.size)
        assertTrue(marked.all { it.x in 15.99..184.01 && it.y in 15.99..284.01 })
    }

    @Test
    fun keysFoldWidthAccentsAndCaseAndClipLongNames() {
        assertEquals("cafe", Text.key("  Ｃａｆé "))
        assertEquals("field", Text.key("ﬁeld"))
        assertEquals("barlisboa", Text.key("Bar, Lisboa!"))
        assertEquals(79, Text.key("a".repeat(100)).length)
    }

    @Test
    fun voteReuseRequiresTheSameUniquePlacesAndAnUnexpiredLink() {
        val votes = decode<CityVotes>(
            """
            {"token":"sample","voters":1,"expiresAt":1000,"places":[
              {"key":"p0","name":"Café","itemId":"a","picks":1,"passes":0}]}
            """,
        )
        val exact = CityPlace("a", "Cafe", 0.0, 0.0)
        val replacement = CityPlace("b", "Cafe", 0.0, 0.0)
        assertTrue(votes.sameSelection(listOf(exact, exact), listOf(exact)))
        assertTrue(votes.sameSelection(listOf(replacement), listOf(replacement)))
        assertTrue(!votes.sameSelection(listOf(replacement), listOf(exact, replacement)))
        assertTrue(votes.isOpen(999))
        assertTrue(!votes.isOpen(1000))
        assertNull(votes.match(replacement, listOf(exact, replacement)))
    }

    @Test
    fun askStartsFromTheOpenLinksPlacesOrTheFirstFive() {
        val pins = (0 until 7).map { CityPlace("$it", "Place $it", 0.0, it.toDouble()) }
        assertEquals(pins.take(5), CityVotes.initialSelection(null, pins))
        val votes = CityVotes("t", 0, 1.0, listOf(CityVotes.Place("p", "Place 6", "6", 0, 0)))
        assertEquals(listOf(pins[6]), CityVotes.initialSelection(votes, pins))
    }

    @Test
    fun convexNumbersDecodeIntoWholeCounts() {
        val votes = decode<CityVotes>(
            """{"token":"t","voters":2.0,"expiresAt":1.5e12,"places":[{"key":"k","name":"Cafe","itemId":"a","picks":3.0,"passes":1.0}]}""",
        )
        assertEquals(2, votes.voters)
        assertEquals(3, votes.places.single().picks)
        assertEquals(1, votes.places.single().passes)
    }
}
