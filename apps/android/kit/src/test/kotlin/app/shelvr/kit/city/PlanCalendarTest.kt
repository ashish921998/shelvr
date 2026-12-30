package app.shelvr.kit.city

import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlanCalendarTest {
    private fun day(key: String) = requireNotNull(PlanDay.parse(key))

    @Test
    fun weeksRunMondayToSundayAcrossMonthAndYearEnds() {
        assertEquals(
            listOf("2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"),
            day("2026-12-03").week.map { it.key },
        )
        assertEquals(
            listOf("2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"),
            day("2027-01-03").week.map { it.key },
        )
        assertEquals("2026-11-30", day("2026-11-30").week.first().key)
    }

    @Test
    fun invalidDayKeysAreRejected() {
        listOf("2026-02-30", "2026-13-01", "soon", "2026-12", "2026-1-5", "02026-01-05", "+2026-01-05").forEach {
            assertNull(it, PlanDay.parse(it))
        }
    }

    @Test
    fun aDayKeepsItsKeyAndOrdersByDate() {
        assertEquals("2026-12-03", day("2026-12-03").key)
        assertEquals("2027-01-01", day("2026-12-31").adding(1).key)
        assertEquals("2027-02-28", day("2027-03-01").adding(-1).key)
        assertTrue(day("2026-12-03") < day("2026-12-04"))
        assertEquals(6L, day("2026-12-05").daysSince(day("2026-11-29")))
    }

    @Test
    fun theTripQueryReachesBackFarEnoughForTheLongestTrip() {
        val week = day("2026-12-03").week
        val (from, to) = requireNotNull(PlanCalendar.tripRange(week))
        assertEquals("2026-11-16", from.key)
        assertEquals("2026-12-06", to.key)
        val longest = CalendarTrip("t", null, "Rome", from.key, PlanCalendar.LONGEST_TRIP)
        assertEquals(listOf(PlanCalendar.LONGEST_TRIP), PlanCalendar.trips(week[0], listOf(longest)).map { it.day })
        assertNull(PlanCalendar.tripRange(emptyList()))
    }

    @Test
    fun aTripCoversItsDaysOnlyAndNumbersThemFromOne() {
        val lisbon = CalendarTrip("a", "Lisbon", "Lisbon", "2026-11-29", 3)
        val undated = CalendarTrip("b", null, "Rome", null, 2)
        val trips = listOf(lisbon, undated)
        assertTrue(PlanCalendar.trips(day("2026-11-28"), trips).isEmpty())
        assertEquals(listOf(CalendarTripDay(lisbon, 1)), PlanCalendar.trips(day("2026-11-29"), trips))
        assertEquals(listOf(CalendarTripDay(lisbon, 3)), PlanCalendar.trips(day("2026-12-01"), trips))
        assertTrue(PlanCalendar.trips(day("2026-12-02"), trips).isEmpty())
    }

    @Test
    fun todayFollowsTheGivenTimeZone() {
        val lateUtc = Instant.parse("2026-12-03T20:00:00Z")
        assertEquals("2026-12-04", PlanDay.today(ZoneId.of("Asia/Tokyo"), lateUtc).key)
        assertEquals("2026-12-03", PlanDay.today(ZoneId.of("America/Los_Angeles"), lateUtc).key)
        assertEquals(day("2026-09-06"), PlanDay.today(ZoneId.of("America/Santiago"), Instant.parse("2026-09-06T12:00:00Z")))
    }

    private fun plan(id: String, date: String, stops: List<Pair<Double, Double>> = emptyList()) =
        SavedDatePlan(id, "Barcelona", date, stops.map { (lat, lng) -> SavedDatePlan.Stop("Stop", lat, lng) })

    private fun stop(lat: Double, lng: Double) = EveningStop(slot = "first", source = "saved", name = "Stop", lat = lat, lng = lng)

    @Test
    fun anAgendaHoldsTheDaysTripsAndPlansOnly() {
        val lisbon = CalendarTrip("a", "Lisbon", "Lisbon", "2026-12-04", 2)
        val plans = listOf(plan("p1", "2026-12-05"), plan("p2", "2026-12-06"))
        val saturday = PlanCalendar.agenda(day("2026-12-05"), listOf(lisbon), plans)
        assertEquals(listOf(CalendarTripDay(lisbon, 2)), saturday.trips)
        assertEquals(listOf("p1"), saturday.plans.map { it.id })
        assertFalse(saturday.isEmpty)
        assertTrue(PlanCalendar.agenda(day("2026-12-07"), listOf(lisbon), plans).isEmpty)
    }

    @Test
    fun aSavedPlanMatchesAnEveningByItsStopsPlaces() {
        val saved = plan("p", "2026-12-05", listOf(41.39 to 2.17, 41.40 to 2.18))
        assertTrue(saved.matches(listOf(stop(41.39, 2.17), stop(41.40, 2.18)), listId = null))
        assertFalse(saved.matches(listOf(stop(41.40, 2.18), stop(41.39, 2.17)), listId = null))
        assertFalse(saved.matches(listOf(stop(41.39, 2.17), stop(41.41, 2.18)), listId = null))
        assertFalse(saved.matches(listOf(stop(41.39, 2.17)), listId = null))
    }

    @Test
    fun identicalStopsOnTheSameDayMatchOnlyWithinTheirSourceList() {
        val json = Json { ignoreUnknownKeys = true }
        val fields = """
            "city":"Barcelona","date":"2026-12-05",
            "stops":[{"name":"Stop","lat":41.39,"lng":2.17},{"name":"Stop","lat":41.40,"lng":2.18}]
        """
        val personal = json.decodeFromString<SavedDatePlan>("""{"_id":"p",$fields}""")
        val shared = json.decodeFromString<SavedDatePlan>("""{"_id":"s","listId":"a",$fields}""")
        val stops = listOf(stop(41.39, 2.17), stop(41.40, 2.18))
        assertTrue(personal.matches(stops, listId = null))
        assertFalse(personal.matches(stops, listId = "a"))
        assertFalse(shared.matches(stops, listId = null))
        assertTrue(shared.matches(stops, listId = "a"))
        assertFalse(shared.matches(stops, listId = "b"))
    }

    @Test
    fun savingADaySendsTheStopsPlacesAndOnlyTheirKnownFields() {
        val call = PlanCalendar.saveDatePlan(
            "Barcelona",
            day("2026-12-05"),
            listOf(EveningStop(slot = "first", source = "saved", itemId = "i1", name = "Bar", lat = 41.39, lng = 2.17, area = "Gràcia", why = "Cosy")),
            listId = "l1",
        )
        assertEquals("savedDatePlans:saveDatePlan", call.name)
        assertEquals(
            mapOf(
                "city" to "Barcelona",
                "date" to "2026-12-05",
                "stops" to listOf(mapOf("name" to "Bar", "lat" to 41.39, "lng" to 2.17, "itemId" to "i1", "area" to "Gràcia")),
                "listId" to "l1",
            ),
            call.args,
        )
        assertFalse("listId" in PlanCalendar.saveDatePlan("Barcelona", day("2026-12-05"), emptyList()).args)
    }

    @Test
    fun theCalendarReadsTripsAndPlansForARangeAndDeletesAPlanById() {
        val (from, to) = requireNotNull(PlanCalendar.tripRange(day("2026-12-03").week))
        val trips = PlanCalendar.calendarTrips(from, to)
        assertEquals("tripPlannerData:listTripsStarting", trips.name)
        assertEquals(mapOf("from" to "2026-11-16", "to" to "2026-12-06"), trips.args)
        assertEquals(mapOf("from" to "2026-11-30", "to" to "2026-12-06"), PlanCalendar.savedDatePlans(day("2026-11-30"), day("2026-12-06")).args)
        val delete = PlanCalendar.deleteDatePlan("p1")
        assertEquals("savedDatePlans:deleteDatePlan", delete.name)
        assertEquals(mapOf("planId" to "p1"), delete.args)
    }
}
