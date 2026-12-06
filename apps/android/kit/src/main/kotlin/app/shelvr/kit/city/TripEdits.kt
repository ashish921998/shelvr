package app.shelvr.kit.city

import kotlinx.serialization.Serializable

@Serializable
data class TripSavePlace(val itemId: String, val name: String)

@Serializable
data class TripSearchPlace(
    val name: String,
    val lat: Double,
    val lng: Double,
    val appleId: String? = null,
    val category: String? = null,
    val area: String? = null,
)

@Serializable
data class TripMatches(val available: Boolean, val places: List<TripSearchPlace>)

sealed interface TripPlaceChoice {
    data class Saved(val place: TripSavePlace) : TripPlaceChoice

    data class Search(val place: TripSearchPlace) : TripPlaceChoice
}

@Serializable
data class TripPosition(
    @Serializable(with = WholeNumber::class) val day: Int,
    @Serializable(with = WholeNumber::class) val index: Int,
)

object TripEdit {
    private val TIME = Regex("^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")

    fun day(requested: Int, count: Int): Int =
        if (requested in 0..maxOf(0, count)) requested else minOf(1, maxOf(0, count))

    fun alreadyOnTrip(place: TripSearchPlace, trip: CityTrip): Boolean =
        (trip.days.flatten() + trip.unplanned).any { stop ->
            if (stop.appleId != null && place.appleId != null) return@any stop.appleId == place.appleId
            if (CityPlace.km(stop.lat, stop.lng, place.lat, place.lng) > 0.3) return@any false
            if (CityPlace.key(stop.name) == CityPlace.key(place.name)) return@any true
            EveningStop.containsRun(EveningStop.words(stop.name), EveningStop.words(place.name))
        }

    fun renamed(input: String, current: String?): Boolean = CityPlace.collapseWhitespace(input) != (current ?: "")

    fun validTime(input: String): Boolean = input.isEmpty() || TIME.matches(input)
}
