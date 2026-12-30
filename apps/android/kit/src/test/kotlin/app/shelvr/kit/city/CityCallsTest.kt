package app.shelvr.kit.city

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class CityCallsTest {
    private val stop = CityTrip.Stop(id = "s", name = "Stop", time = "09:00", note = null, lat = 0.0, lng = 0.0)

    @Test
    fun numbersGoToConvexAsFloatsAndOptionalArgumentsAreLeftOut() {
        val trip = CityCalls.planTrip("Lisbon", 3, "balanced", listOf("food"), null, "", "en", null)
        assertEquals("tripPlanner:createTripPlan", trip.name)
        assertEquals(3.0, trip.args["days"])
        assertFalse("startDate" in trip.args || "stay" in trip.args || "listId" in trip.args)
        val dated = CityCalls.planTrip("Lisbon", 3, "easy", emptyList(), LocalDate.of(2027, 1, 2), "Hotel", "en", "l")
        assertEquals("2027-01-02", dated.args["startDate"])
        assertEquals("Hotel", dated.args["stay"])
        assertEquals(mapOf("stopId" to "s", "day" to 1.0, "index" to 0.0), CityCalls.moveTripStop("s", 1, 0).args)
    }

    @Test
    fun stopDetailsSendOnlyChangedFieldsAndNullToClear() {
        assertEquals(mapOf("stopId" to "s"), CityCalls.updateStop(stop, "09:00", "").args)
        assertEquals(mapOf("stopId" to "s", "time" to null, "note" to "Book"), CityCalls.updateStop(stop, "", "Book").args)
    }

    @Test
    fun aShareSendsEachPlaceOnceAndADateKeepsItsListAndFirstSpot() {
        val pin = CityPlace("a", "Cafe", 1.0, 2.0)
        val share = CityCalls.createPlanShare("Lisbon", "space", listOf(pin, pin))
        assertEquals(listOf(mapOf("itemId" to "a", "name" to "Cafe", "why" to "")), share.args["places"])
        val date = CityCalls.planDate("Lisbon", "surprise", "en", "list", DateStart("Cafe", 1.0, 2.0))
        assertEquals(mapOf("name" to "Cafe", "lat" to 1.0, "lng" to 2.0), date.args["firstSpot"])
        assertEquals("list", date.args["listId"])
        assertEquals("sharedLists:listDateStarts", CityCalls.dateStarts("Lisbon", "list").name)
        assertEquals("datePlanData:listDateKinds", CityCalls.dateKinds("Lisbon").name)
        assertEquals(mapOf("city" to "Lisbon", "curated" to true), CityCalls.dateKinds("Lisbon").args)
        assertEquals(
            mapOf("lat" to 1.0, "lng" to 2.0),
            CityCalls.changeVisit(pin, true).args["spot"],
        )
    }
}
