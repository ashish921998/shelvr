package app.shelvr.kit.city

import app.shelvr.kit.map.PlaceIdentity
import java.time.LocalDateTime
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class EveningStop(
    val slot: String,
    val source: String,
    val itemId: String? = null,
    val name: String,
    val lat: Double,
    val lng: Double,
    val appleId: String? = null,
    val area: String? = null,
    val why: String? = null,
) {
    fun pairs(other: EveningStop): Boolean {
        val distance = PlaceIdentity.km(lat, lng, other.lat, other.lng)
        if (slot == other.slot || (source == "suggested" && other.source == "suggested") || distance > 1.5) return false
        if (appleId != null && other.appleId != null) return appleId != other.appleId
        return !PlaceIdentity.nearNamesake(name, lat, lng, other.name, other.lat, other.lng)
    }
}

@Serializable
data class CuratedCity(val open: Boolean, val city: String? = null) {
    fun adds(cities: List<String>): String? = city?.takeIf { open && cities.none { known -> known.trim().equals(it, ignoreCase = true) } }
}

data class DateWhen(val date: String, val classic: Int, val lowkey: Int) {
    companion object {
        private const val LATEST_START = 23 * 60

        fun on(day: PlanDay, now: LocalDateTime = LocalDateTime.now()): DateWhen {
            val soonest = if (day.date == now.toLocalDate()) (now.hour * 60 + now.minute + 59) / 30 * 30 else 0
            fun start(usual: Int) = maxOf(usual, soonest).coerceAtMost(LATEST_START)
            return DateWhen(day.key, classic = start(19 * 60), lowkey = start(10 * 60))
        }
    }
}

@Serializable
data class Evening(
    @Serializable(with = WholeNumber::class) val first: Int,
    @Serializable(with = WholeNumber::class) val second: Int,
)

@Serializable
data class CityDate(
    val status: String,
    val city: String,
    val kind: String,
    val stops: List<EveningStop>,
    val evenings: List<Evening>,
) {
    fun nextRound(tried: Set<Int>, current: Int, next: Int): Set<Int> {
        val shown = tried + current
        return if (next in shown) emptySet() else shown
    }

    fun swap(evening: Evening, first: Boolean, tried: Set<Int>): Evening? {
        val keptIndex = if (first) evening.second else evening.first
        val currentIndex = if (first) evening.first else evening.second
        val kept = stops.getOrNull(keptIndex) ?: return null
        val slot = if (first) "first" else "second"
        val options = stops.indices
            .filter { it != currentIndex && stops[it].slot == slot && stops[it].pairs(kept) }
            .sortedWith(
                compareBy<Int> { PlaceIdentity.km(stops[it].lat, stops[it].lng, kept.lat, kept.lng) }.thenBy { it },
            )
        val next = options.firstOrNull { it !in tried } ?: options.firstOrNull() ?: return null
        return if (first) evening.copy(first = next) else evening.copy(second = next)
    }
}

@Serializable
data class TripPlanResult(
    val tripId: String? = null,
    @Serializable(with = WholeNumber::class) val saves: Int,
    @Serializable(with = WholeNumber::class) val suggested: Int,
)

@Serializable
data class CityTrip(
    val name: String? = null,
    val listId: String? = null,
    val city: String,
    val stay: Stay? = null,
    val dayStarts: List<String?>? = null,
    val days: List<List<Stop>>,
    val unplanned: List<Stop>,
) {
    val placeCount: Int get() = days.sumOf { it.size }

    val stayPoint: TripPoint?
        get() {
            val lat = stay?.lat ?: return null
            val lng = stay.lng ?: return null
            return TripPoint(lat, lng)
        }

    fun stops(on: Int): List<Stop> = if (on == 0) unplanned else days.getOrNull(on - 1).orEmpty()

    fun dayStart(day: Int): Int? = TripTimeline.clock(dayStarts?.getOrNull(day - 1))

    fun timeline(day: Int): TripDayTimeline = TripTimeline.day(stops(day), dayStart(day), stayPoint)

    @Serializable
    data class Stop(
        @SerialName("_id") val id: String,
        val appleId: String? = null,
        val name: String,
        val area: String? = null,
        val why: String? = null,
        val time: String? = null,
        val note: String? = null,
        val lat: Double,
        val lng: Double,
        val source: String? = null,
        val itemId: String? = null,
        val category: String? = null,
        val slot: String? = null,
        @Serializable(with = WholeNumber::class) val minutes: Int? = null,
    )

    @Serializable
    data class Stay(val name: String, val lat: Double? = null, val lng: Double? = null)
}

@Serializable
data class DateWalk(
    val evening: Evening,
    val firstLocked: Boolean = false,
    val triedFirst: Set<Int> = emptySet(),
    val triedSecond: Set<Int> = emptySet(),
) {
    fun next(date: CityDate, first: Boolean): DateWalk? {
        if (first && firstLocked) return null
        val tried = if (first) triedFirst else triedSecond
        val swapped = date.swap(evening, first, tried) ?: return null
        val current = if (first) evening.first else evening.second
        val round = date.nextRound(tried, current, if (first) swapped.first else swapped.second)
        return if (first) {
            copy(evening = swapped, triedFirst = round, triedSecond = emptySet())
        } else {
            copy(evening = swapped, triedFirst = emptySet(), triedSecond = round)
        }
    }

    fun canChange(date: CityDate, first: Boolean): Boolean = next(date, first) != null
}
