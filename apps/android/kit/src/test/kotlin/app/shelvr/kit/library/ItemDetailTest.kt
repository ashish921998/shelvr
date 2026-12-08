package app.shelvr.kit.library

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ItemDetailTest {
    private fun save(fields: String): LibrarySave =
        LibraryJson.decodeFromString("""{"_id":"a","_creationTime":1000,"status":"ready"$fields}""")

    @Test
    fun itemAnalyticsMatchesIos() {
        val properties = ItemAnalytics.properties(save(""","type":"note""""), nowMillis = 4000)
        assertEquals(mapOf("item_id" to "a", "item_type" to "note", "saved_at" to 1000.0, "item_age_ms" to 3000.0), properties)
        assertEquals("link", ItemAnalytics.properties(save(""))!!["item_type"])
        assertEquals(0.0, ItemAnalytics.properties(save(""), nowMillis = 0)!!["item_age_ms"])
        assertNull(ItemAnalytics.properties(save(""","fixtureKey":"demo"""")))
        assertEquals("home", ItemAnalytics.source("home"))
        assertEquals("direct", ItemAnalytics.source("x"))
        assertEquals("direct", ItemAnalytics.source(null))
    }

    @Test
    fun planNeedsACityAndAPlace() {
        val pins = ""","placePins":[{"name":"Cafe"}]"""
        assertEquals("/go-out?city=S%C3%A3o%20Paulo", save(""","cities":["São Paulo","Lisbon"]$pins""").planRoute)
        assertNull(save(""","cities":["Lisbon"]""").planRoute)
        assertNull(save(pins).planRoute)
    }

    @Test
    fun onlyPinsWithCoordinatesGoOnTheMap() {
        val item = save(""","placePins":[{"name":"A","lat":1.5,"lng":2.5},{"name":"B","lat":1.0},{"name":"C"}]""")
        assertEquals(listOf("A"), item.mappedPins.map { it.name })
    }

    @Test
    fun openInMapsLabelsTheExactPoint() {
        val cafe = EditablePlace("Café (Zilker)", lat = 0.0001, lng = -97.7729)
        assertEquals("geo:0,0?q=0.0001,-97.7729(Caf%C3%A9%20%28Zilker%29)", cafe.geoUri)
        assertNull(EditablePlace("No point", lat = 1.0).geoUri)
    }
}
