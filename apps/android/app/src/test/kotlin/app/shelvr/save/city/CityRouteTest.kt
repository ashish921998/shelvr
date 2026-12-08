package app.shelvr.save.city

import app.shelvr.kit.city.PlanLink
import org.junit.Assert.assertEquals
import org.junit.Test

class CityRouteTest {
    private fun route(link: String) = PlanLink.parse(link)?.let(CityRoute::from)

    @Test
    fun aPlanLinkWithoutACityOpensThePickerForItsPlanAndList() {
        assertEquals(CityRoute.Cities(), route("/cities"))
        assertEquals(CityRoute.Cities(CityRoute.Pick.GO_OUT), route("/date-plan"))
        assertEquals(CityRoute.Cities(CityRoute.Pick.GO_OUT, "shared-list"), route("/date-plan?listId=shared-list"))
        assertEquals(CityRoute.Cities(CityRoute.Pick.GO_OUT, "shared-list"), route("/go-out?listId=shared-list"))
        assertEquals(CityRoute.Cities(CityRoute.Pick.TRIP, "shared-list"), route("/new-trip?mode=generate&listId=shared-list"))
    }

    @Test
    fun aPlanLinkWithACityKeepsItsList() {
        assertEquals(CityRoute.DatePlan("Lisbon", "shared-list"), route("/date-plan?city=Lisbon&listId=shared-list"))
        assertEquals(CityRoute.NewTrip("Lisbon", "shared-list"), route("/new-trip?city=Lisbon&listId=shared-list"))
    }

    @Test
    fun aDatedPlanLinkKeepsAValidDayThroughThePicker() {
        assertEquals(CityRoute.DatePlan("Lisbon", date = "2026-12-05"), route("/date-plan?city=Lisbon&date=2026-12-05"))
        assertEquals(CityRoute.DatePlan("Lisbon"), route("/date-plan?city=Lisbon&date=2026-02-30"))
        assertEquals(CityRoute.Cities(CityRoute.Pick.GO_OUT, date = "2026-12-05"), route("/go-out?date=2026-12-05"))
        assertEquals(CityRoute.GoOut("Lisbon"), route("/go-out?city=Lisbon&date=2026-12-05"))
    }

    @Test
    fun theCalendarLinkKeepsItsCity() {
        assertEquals(CityRoute.Calendar(), route("/calendar"))
        assertEquals(CityRoute.Calendar("Lisbon"), route("/calendar?city=Lisbon"))
    }
}
