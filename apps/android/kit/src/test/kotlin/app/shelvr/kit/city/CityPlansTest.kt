package app.shelvr.kit.city

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CityPlansTest {
    @Test
    fun swappingStopsKeepsASavedAnchorAndCyclesNearestValidVenues() {
        val date = decode<CityDate>(
            """
            {"city":"City","status":"ready","kind":"classic","evenings":[{"first":0,"second":1}],"stops":[
              {"name":"First","lat":0,"lng":0,"slot":"first","source":"save"},
              {"name":"Second","lat":0,"lng":0.001,"slot":"second","source":"suggested"},
              {"name":"Nearest","lat":0,"lng":0.002,"slot":"first","source":"save"},
              {"name":"Further","lat":0,"lng":0.004,"slot":"first","source":"save"},
              {"name":"Two suggestions","lat":0,"lng":0.001,"slot":"first","source":"suggested"},
              {"name":"Too far","lat":0,"lng":1,"slot":"first","source":"save"}]}
            """,
        )
        val start = date.evenings.first()
        assertEquals(2, date.swap(start, true, emptySet())?.first)
        assertEquals(3, date.swap(start, true, setOf(2))?.first)
        assertEquals(2, date.swap(start, true, setOf(2, 3))?.first)
        assertEquals(emptySet<Int>(), date.nextRound(setOf(0, 2), 3, 2))
        assertEquals(setOf(0, 2), date.nextRound(setOf(0), 2, 3))
        assertNull(date.swap(start, false, emptySet()))
        assertFalse(DateWalk(start, firstLocked = true).canChange(date, true))
    }

    @Test
    fun rollAvoidsThePriorChoiceAndUsesTheCityAndCategory() {
        val places = GoOutPlace.distinct(
            decode(
                """
                [{"name":"Coffee","city":" CITY ","lat":0,"lng":0,"kinds":["coffee"]},
                 {"name":"Store","city":"City","lat":1,"lng":1,"category":"Store"},
                 {"name":"Away","city":"Other","lat":1,"lng":1,"kinds":["food"]}]
                """,
            ),
            "City",
        )
        assertEquals(listOf("Coffee", "Store"), places.map { it.name })
        assertEquals(listOf("Coffee"), places.filter { it.matches("food") }.map { it.name })
        assertEquals(places[1], GoOutPlace.rolled(places, places[0]))
        assertNull(GoOutPlace.rolled(emptyList(), null))
    }

    @Test
    fun legacyPinsUseCityScopedLibraryMembershipForQuickPicks() {
        val mapped = decode<List<GoOutPlace>>("""[{"name":"Legacy cafe","lat":1,"lng":2},{"name":"Other location","lat":3,"lng":4}]""")
        val cityRows = decode<List<CitySave>>(
            """
            [{"_id":"fixture","_creationTime":0,"status":"ready","cities":["Austin"],
              "placePins":[{"name":"Legacy cafe","lat":1,"lng":2}]}]
            """,
        )
        assertEquals(listOf("Legacy cafe"), GoOutPlace.distinct(mapped, "Austin", cityRows).map { it.name })
        assertTrue(GoOutPlace.distinct(mapped, "Houston").isEmpty())
    }

    @Test
    fun countryChoicesMatchTheBackendAndDatesAreInclusive() {
        val supported = decode<Map<String, String>>(java.io.File("../../backend/convex/model/tripCountries.json").readText())
        assertEquals(supported.keys, BlankTrip.countryCodes.toSet())
        assertEquals(3, BlankTrip.dayCount(LocalDate.of(2026, 10, 31), LocalDate.of(2026, 11, 2)))
        assertEquals("2026-03-09", BlankTrip.dateKey(LocalDate.of(2026, 3, 9)))
    }

    @Test
    fun limitingTripNamesPreservesWholeCharacters() {
        val prefix = "a".repeat(79)
        assertEquals(prefix, BlankTrip.limitedName(prefix + "😀"))
        assertEquals(80, BlankTrip.limitedName("a".repeat(78) + "😀").length)
        assertEquals("a".repeat(79), BlankTrip.limitedName("a".repeat(79) + "👍🏽"))
    }

    @Test
    fun generationUsesTheEditedDestinationIncludingReservedCharacters() {
        val link = checkNotNull(PlanLink.parse(BlankTrip.generationLink("  A & B  ")))
        assertEquals(listOf("new-trip"), link.path)
        assertEquals("A & B", link.value("city"))
        assertEquals("generate", link.value("mode"))
    }

    @Test
    fun tripDayLinksAndOptionalStopTimesMatchTheContract() {
        assertEquals(0, TripEdit.day(0, 3))
        assertEquals(2, TripEdit.day(2, 3))
        assertEquals(1, TripEdit.day(18, 3))
        for (value in listOf("", "00:00", "23:59")) assertTrue(value, TripEdit.validTime(value))
        for (value in listOf("24:00", "1:00", "12:60")) assertFalse(value, TripEdit.validTime(value))
    }

    @Test
    fun searchLabelsUseTheSameVenueRulesAsTheTrip() {
        val trip = decode<CityTrip>(
            """{"city":"Lisbon","days":[[{"_id":"stop","name":"Santa Joana","lat":0,"lng":0,"appleId":"one"}]],"unplanned":[]}""",
        )
        fun candidate(name: String, id: String?, lng: Double) = TripSearchPlace(name, 0.0, lng, id)
        assertTrue(TripEdit.alreadyOnTrip(candidate("Alias", "one", 3.0), trip))
        assertFalse(TripEdit.alreadyOnTrip(candidate("Santa Joana", "two", 0.0), trip))
        assertTrue(TripEdit.alreadyOnTrip(candidate("Locke de Santa Joana", null, 0.001), trip))
        assertFalse(TripEdit.alreadyOnTrip(candidate("Santa Joana", null, 1.0), trip))
    }

    @Test
    fun tripPlaceCountCountsScheduledStopsOnly() {
        val stop = """{"_id":"s","name":"Cafe","lat":0,"lng":0}"""
        val trip = decode<CityTrip>("""{"city":"Lisbon","days":[[$stop,$stop],[],[$stop]],"unplanned":[$stop]}""")
        assertEquals(3, trip.placeCount)
    }

    @Test
    fun renameCountsOnlyARealChange() {
        assertFalse(TripEdit.renamed("  Lisbon   trip ", "Lisbon trip"))
        assertTrue(TripEdit.renamed("Lisbon", "Lisbon trip"))
        assertTrue(TripEdit.renamed("", "Lisbon trip"))
        assertFalse(TripEdit.renamed(" ", null))
    }
}
