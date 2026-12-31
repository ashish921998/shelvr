package app.shelvr.kit.city

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeParseException
import java.time.temporal.ChronoUnit
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class CalendarTrip(
    @SerialName("_id") val id: String,
    val name: String? = null,
    val city: String,
    val startDate: String? = null,
    @Serializable(with = WholeNumber::class) val dayCount: Int,
)

data class CalendarTripDay(val trip: CalendarTrip, val day: Int)

private const val MAX_STOP_NAME_CHARS = 80
private const val MAX_APPLE_ID_CHARS = 100

private const val SERVER_SPACES =
    "\t\n\u000B\u000C\r \u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF"

private fun isServerSpace(c: Char): Boolean = c in SERVER_SPACES

private fun serverTidy(text: String, max: Int): String =
    text.map { if (isServerSpace(it)) ' ' else it }.joinToString("").split(' ').filter { it.isNotEmpty() }.joinToString(" ")
        .take(max).trimEnd(' ')

private fun storedStopName(name: String): String = serverTidy(name, MAX_STOP_NAME_CHARS)

private fun storedAppleId(id: String?): String? = id?.let { serverTidy(it, MAX_APPLE_ID_CHARS) }?.ifEmpty { null }

@Serializable
data class SavedDatePlan(
    @SerialName("_id") val id: String,
    val city: String,
    val date: String,
    val stops: List<Stop>,
    val listId: String? = null,
) {
    @Serializable
    data class Stop(val name: String, val lat: Double, val lng: Double, val area: String? = null, val appleId: String? = null) {
        fun matches(other: EveningStop): Boolean {
            if (lat != other.lat || lng != other.lng) return false
            val mine = storedAppleId(appleId)
            val theirs = storedAppleId(other.appleId)
            if (mine != null && theirs != null) return mine == theirs
            return storedStopName(name) == storedStopName(other.name)
        }
    }

    fun matches(evening: List<EveningStop>, listId: String?): Boolean =
        this.listId == listId && stops.size == evening.size && stops.zip(evening).all { (saved, stop) -> saved.matches(stop) }
}

data class PlanDay(val date: LocalDate) : Comparable<PlanDay> {
    val key: String get() = date.toString()

    val week: List<PlanDay> get() = (0L until 7L).map { adding(it - (date.dayOfWeek.value - 1)) }

    fun adding(days: Long): PlanDay = PlanDay(date.plusDays(days))

    fun daysSince(start: PlanDay): Long = ChronoUnit.DAYS.between(start.date, date)

    override fun compareTo(other: PlanDay): Int = date.compareTo(other.date)

    companion object {
        private val KEY = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")

        fun parse(key: String): PlanDay? {
            if (!KEY.matches(key)) return null
            return try {
                PlanDay(LocalDate.parse(key))
            } catch (_: DateTimeParseException) {
                null
            }
        }

        fun today(zone: ZoneId = ZoneId.systemDefault(), now: Instant = Instant.now()): PlanDay = PlanDay(now.atZone(zone).toLocalDate())
    }
}

data class PlanAgenda(val trips: List<CalendarTripDay>, val plans: List<SavedDatePlan>) {
    val isEmpty: Boolean get() = trips.isEmpty() && plans.isEmpty()
}

object PlanCalendar {
    const val LONGEST_TRIP = 15

    fun tripRange(week: List<PlanDay>): Pair<PlanDay, PlanDay>? {
        val first = week.firstOrNull() ?: return null
        return first.adding(-(LONGEST_TRIP - 1L)) to week.last()
    }

    fun trips(day: PlanDay, trips: List<CalendarTrip>): List<CalendarTripDay> =
        trips.mapNotNull { trip ->
            val start = trip.startDate?.let { PlanDay.parse(it) } ?: return@mapNotNull null
            val offset = day.daysSince(start)
            if (offset < 0 || offset >= trip.dayCount) null else CalendarTripDay(trip, offset.toInt() + 1)
        }.sortedWith(compareBy({ it.trip.startDate.orEmpty() }, { it.trip.id }))

    fun agenda(day: PlanDay, trips: List<CalendarTrip>, plans: List<SavedDatePlan>): PlanAgenda =
        PlanAgenda(trips(day, trips), plans.filter { it.date == day.key })

    fun calendarTrips(from: PlanDay, to: PlanDay) =
        ConvexCall("tripPlannerData:listTripsStarting", mapOf("from" to from.key, "to" to to.key))

    fun savedDatePlans(from: PlanDay, to: PlanDay) =
        ConvexCall("savedDatePlans:listDatePlansBetween", mapOf("from" to from.key, "to" to to.key))

    fun deleteDatePlan(id: String) = ConvexCall("savedDatePlans:deleteDatePlan", mapOf("planId" to id))

    fun saveDatePlan(city: String, day: PlanDay, stops: List<EveningStop>, listId: String? = null) = ConvexCall(
        "savedDatePlans:saveDatePlan",
        buildMap {
            put("city", city)
            put("date", day.key)
            put(
                "stops",
                stops.map { stop ->
                    buildMap<String, Any?> {
                        put("name", stop.name)
                        put("lat", stop.lat)
                        put("lng", stop.lng)
                        stop.appleId?.let { put("appleId", it) }
                        stop.itemId?.let { put("itemId", it) }
                        stop.area?.let { put("area", it) }
                    }
                },
            )
            listId?.let { put("listId", it) }
        },
    )
}
