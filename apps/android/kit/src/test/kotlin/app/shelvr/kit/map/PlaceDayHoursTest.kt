package app.shelvr.kit.map

import java.time.Instant
import java.util.Locale
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlaceDayHoursTest {
    private fun hours(text: String) = requireNotNull(PlaceDayHours.parse(Json.parseToJsonElement(text)))

    @Test
    fun placeHoursFollowTheVenueDate() {
        val closed = hours("""{"localDate":"2026-11-26","timeZone":"America/Los_Angeles","intervals":[]}""")
        assertEquals(PlaceDayHours.Display.Closed, closed.display(Instant.parse("2026-11-27T06:55:00Z"), Locale.US))
        assertNull(closed.display(Instant.parse("2026-11-27T08:05:00Z"), Locale.US))
    }

    @Test
    fun placeHoursShowSplitAndOvernightRangesInClockOrder() {
        val split = hours(
            """{"localDate":"2026-11-27","timeZone":"America/Los_Angeles","intervals":[{"opensMinute":1080,"closesMinute":1560},{"opensMinute":660,"closesMinute":840.0}]}""",
        )
        assertEquals(
            PlaceDayHours.Display.Ranges("11:00–14:00 · 18:00–02:00"),
            split.display(Instant.parse("2026-11-27T18:00:00Z"), Locale.FRANCE),
        )
    }

    @Test
    fun placeHoursDistinguishAnAllDayScheduleFromInvalidData() {
        val now = Instant.parse("2026-11-27T18:00:00Z")
        val allDay = hours("""{"localDate":"2026-11-27","timeZone":"America/Los_Angeles","intervals":[{"opensMinute":0,"closesMinute":1440}]}""")
        val invalid = hours("""{"localDate":"2026-11-27","timeZone":"America/Los_Angeles","intervals":[{"opensMinute":600,"closesMinute":599}]}""")
        assertEquals(PlaceDayHours.Display.AllDay, allDay.display(now, Locale.US))
        assertNull(invalid.display(now, Locale.US))
    }

    @Test
    fun mapRowsAcceptOptionalVerifiedHours() {
        val places = MapRows.saved(
            Json.parseToJsonElement(
                """[
                {"itemId":"malformed","name":"Deli","lat":37.79,"lng":-122.39,"kinds":[],"todayHours":{"localDate":"2026-11-26","timeZone":"America/Los_Angeles"}},
                {"itemId":"known","name":"Oyster Bar","lat":37.79,"lng":-122.39,"kinds":["food"],"todayHours":{"localDate":"2026-11-26","timeZone":"America/Los_Angeles","intervals":[]}},
                {"itemId":"old","name":"Cafe","lat":37.79,"lng":-122.39,"kinds":["coffee"]}
                ]""",
            ),
        )
        assertEquals(listOf("Deli", "Oyster Bar", "Cafe"), places.map { it.name })
        assertEquals(listOf(false, true, false), places.map { it.todayHours != null })
    }

    @Test
    fun invalidDiscoverHoursDoNotHideAnyVenues() {
        val area = MapRows.area(
            Json.parseToJsonElement(
                """{"complete":true,"places":[
                {"_id":"malformed","name":"Deli","appleId":"first","city":"City","lat":37.79,"lng":-122.39,"kinds":[],"todayHours":{"localDate":"2026-11-26","timeZone":"America/Los_Angeles","intervals":[{"opensMinute":"600","closesMinute":720}]}},
                {"_id":"known","name":"Cafe","appleId":"second","city":"City","lat":37.79,"lng":-122.39,"kinds":[],"todayHours":{"localDate":"2026-11-26","timeZone":"America/Los_Angeles","intervals":[]}}
                ]}""",
            ),
        )
        assertEquals(listOf("Deli", "Cafe"), area.places.map { it.name })
        assertEquals(listOf(false, true), area.places.map { it.todayHours != null })
    }
}
