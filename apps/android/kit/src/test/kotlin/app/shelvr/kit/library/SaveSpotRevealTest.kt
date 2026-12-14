package app.shelvr.kit.library

import org.junit.Assert.assertEquals
import org.junit.Test

class SaveSpotRevealTest {
    @Test
    fun keepsOnlyVenuesInTheWinningCity() {
        val save = LibraryJson.decodeFromString<LibrarySave>(
            """
            {"_id":"a","_creationTime":1,"status":"ready","cities":["A","B"],"placePins":[
              {"name":"12 Main Street","city":"A","lat":0,"lng":1},{"name":"First","city":"B","lat":1,"lng":1},
              {"name":"Second","city":"B","lat":1,"lng":2},{"name":"Legacy","lat":2,"lng":1}]}
            """,
        )
        val reveal = SaveSpotReveal.result(save, loaded = true, waited = 20.0, readyFor = 0.0) as SaveSpotReveal.Spots
        assertEquals("B", reveal.city)
        assertEquals(listOf("First", "Second"), reveal.pins.map { it.name })
        assertEquals(SaveSpotReveal.Finding, SaveSpotReveal.result(null, loaded = false, waited = 24.0, readyFor = 0.0))
        assertEquals(SaveSpotReveal.Map, SaveSpotReveal.result(null, loaded = false, waited = 25.0, readyFor = 0.0))
    }

    @Test
    fun waitsForCitiesThenGivesUpAndNamesTheReason() {
        val ready = LibraryJson.decodeFromString<LibrarySave>("""{"_id":"a","_creationTime":1,"status":"ready","cities":["Lisbon"]}""")
        assertEquals(SaveSpotReveal.Finding, SaveSpotReveal.result(ready, loaded = true, waited = 3.0, readyFor = 9.0))
        assertEquals(SaveSpotReveal.Map, SaveSpotReveal.result(ready, loaded = true, waited = 3.0, readyFor = 10.0))
        assertEquals("no_place", SaveSpotReveal.skipReason(ready, loaded = true))
        assertEquals("missing", SaveSpotReveal.skipReason(null, loaded = true))
        assertEquals("timeout", SaveSpotReveal.skipReason(null, loaded = false))
    }
}
