package app.shelvr.save.city

import app.shelvr.kit.city.PlanDay
import app.shelvr.kit.city.PlanLink
import app.shelvr.kit.city.PlanRoutes
import app.shelvr.kit.city.TripEdit
import kotlinx.serialization.Serializable

@Serializable
sealed interface CityRoute {
    @Serializable enum class Pick { CITY, TRIP, GO_OUT }

    @Serializable data class Cities(val pick: Pick = Pick.CITY, val listId: String? = null, val date: String? = null) : CityRoute

    @Serializable data class Calendar(val city: String? = null) : CityRoute

    @Serializable data class City(val name: String) : CityRoute

    @Serializable data class Card(val city: String) : CityRoute

    @Serializable data class GoOut(val city: String, val listId: String? = null, val from: String = "go_out") : CityRoute

    @Serializable data class DatePlan(val city: String, val listId: String? = null, val date: String? = null) : CityRoute

    @Serializable data class NewTrip(val city: String, val listId: String? = null) : CityRoute

    @Serializable data class BlankTrip(val city: String) : CityRoute

    @Serializable data class Trip(val id: String, val sharedOnly: Boolean = false) : CityRoute

    @Serializable data class AddStop(val tripId: String, val day: Int) : CityRoute

    companion object {
        fun from(link: PlanLink): CityRoute? {
            val city = link.value("city").orEmpty()
            val listId = PlanRoutes.listId(link)
            val date = link.value("date")?.let { PlanDay.parse(it) }?.key
            return when (link.path.firstOrNull()) {
                "city" -> link.path.getOrNull(1)?.let(::City)
                "cities" -> Cities()
                "city-card" -> city.takeIf { it.isNotEmpty() }?.let(::Card)
                "calendar" -> Calendar(city.takeIf { it.isNotEmpty() })
                "go-out" -> if (city.isEmpty()) Cities(Pick.GO_OUT, listId, date) else GoOut(city, listId)
                "date-plan" -> if (city.isEmpty()) Cities(Pick.GO_OUT, listId, date) else DatePlan(city, listId, date)
                "new-trip" -> when {
                    link.value("mode") != "generate" && listId == null -> BlankTrip(city)
                    city.isEmpty() -> Cities(Pick.TRIP, listId)
                    else -> NewTrip(city, listId)
                }
                "trip-plan" -> link.path.getOrNull(1)?.let { Trip(it) }
                "add-trip-stop" -> link.value("tripId")?.takeIf { it.isNotEmpty() }?.let { AddStop(it, TripEdit.day(link.value("day")?.toIntOrNull() ?: 1, Int.MAX_VALUE)) }
                else -> null
            }
        }
    }
}
