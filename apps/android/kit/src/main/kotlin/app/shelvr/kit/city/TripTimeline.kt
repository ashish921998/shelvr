package app.shelvr.kit.city

import app.shelvr.kit.map.MapPinEmoji
import app.shelvr.kit.map.MapPlace
import app.shelvr.kit.map.PlaceIdentity
import java.time.LocalTime
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.max

data class TripPoint(val lat: Double, val lng: Double)

enum class TripTravelMode { WALK, DRIVE }

data class TripLeg(val minutes: Int, val km: Double, val mode: TripTravelMode)

data class TripTimelineStop(
    val stop: CityTrip.Stop,
    val leg: TripLeg?,
    val start: Int,
    val minutes: Int,
    val late: Boolean,
    val wait: Int,
    val missed: Boolean,
) {
    val id: String get() = stop.id
    val end: Int get() = start + minutes
    val warns: Boolean get() = late || missed

    fun timeRange(clock: TripClock): String = clock.range(start, minutes)
}

data class TripDayTimeline(val start: Int, val stops: List<TripTimelineStop>) {
    val km: Double get() = stops.sumOf { it.leg?.km ?: 0.0 }
    val lateCount: Int get() = stops.count { it.late }
}

class TripClock(pattern: String, locale: Locale) {
    private val full = DateTimeFormatter.ofPattern(pattern, locale)
    private val bare = MARKER_LAST.matchEntire(pattern)?.let { DateTimeFormatter.ofPattern(it.groupValues[1], locale) }
    private val marker = bare?.let { DateTimeFormatter.ofPattern("a", locale) }

    fun time(minutes: Int): String = full.format(at(minutes))

    fun range(start: Int, minutes: Int): String {
        val from = at(start)
        val until = TripTimeline.dayMinutes(start) + max(minutes, 0)
        val to = at(until)
        val sameDay = until < MINUTES_PER_DAY
        val leading = if (sameDay && bare != null && marker != null && marker.format(from) == marker.format(to)) bare else full
        return leading.format(from) + " – " + full.format(to)
    }

    private fun at(minutes: Int): LocalTime = TripTimeline.dayMinutes(minutes).let { LocalTime.of(it / 60, it % 60) }

    companion object {
        private const val MINUTES_PER_DAY = 1440
        private val MARKER_LAST = Regex("""^([^']*?)[\s\u00A0\u202F]*a$""")

        fun of(locale: Locale): TripClock = TripClock(
            DateTimeFormatterBuilder.getLocalizedDateTimePattern(null, FormatStyle.SHORT, IsoChronology.INSTANCE, locale),
            locale,
        )
    }
}

enum class TripDistanceUnit { KILOMETERS, MILES }

data class TripDistance(val value: Double, val unit: TripDistanceUnit) {
    companion object {
        private const val KM_PER_MILE = 1.609344
        private val MILE_REGIONS = setOf("US", "GB", "LR", "MM")

        fun road(km: Double, locale: Locale): TripDistance =
            if (locale.country in MILE_REGIONS) TripDistance(km / KM_PER_MILE, TripDistanceUnit.MILES) else TripDistance(km, TripDistanceUnit.KILOMETERS)
    }
}

object TripTimeline {
    const val DEFAULT_START = 9 * 60
    const val SHOWN_WAIT = 30
    const val SHOWN_KM = 0.1
    private const val AFTER_MIDNIGHT = 6 * 60
    private const val WALK_LIMIT_KM = 1.5
    private const val DETOUR = 1.3
    private const val WALK_KMH = 4.8
    private const val DRIVE_KMH = 25.0
    private const val DRIVE_OVERHEAD = 5
    private const val LAST_START = 22 * 60 + 30
    private const val LAST_NIGHT_START = 24 * 60 + 30
    private val nightCategories = setOf("Nightlife", "Brewery", "Distillery", "MusicVenue")
    private val slotOpens = mapOf("lunch" to 12 * 60, "dinner" to 19 * 60, "evening" to 18 * 60)
    private val categoryMinutes = mapOf(
        "Restaurant" to 75, "FoodMarket" to 45, "Cafe" to 45, "Bakery" to 30, "Nightlife" to 90, "Brewery" to 75,
        "Winery" to 90, "Distillery" to 60, "Museum" to 120, "Landmark" to 45, "NationalMonument" to 60,
        "Castle" to 90, "Fortress" to 90, "Park" to 60, "NationalPark" to 180, "Hiking" to 150, "Beach" to 120,
        "Theater" to 150, "MovieTheater" to 150, "MusicVenue" to 120, "Stadium" to 150, "Zoo" to 150,
        "Aquarium" to 120, "Planetarium" to 90, "Spa" to 120, "AmusementPark" to 240, "Store" to 45,
    )
    private val slotMinutes = mapOf("lunch" to 75, "dinner" to 90)

    fun dayMinutes(minutes: Int): Int = minutes.mod(1440)

    fun minutes(stop: CityTrip.Stop): Int = stop.minutes?.takeIf { it > 0 } ?: suggestedMinutes(stop)

    fun suggestedMinutes(stop: CityTrip.Stop): Int =
        stop.category?.let { categoryMinutes[it] } ?: stop.slot?.let { slotMinutes[it] } ?: 60

    fun leg(from: TripPoint, to: TripPoint): TripLeg? {
        val straight = PlaceIdentity.km(from.lat, from.lng, to.lat, to.lng)
        if (straight < 0.05) return null
        val road = straight * DETOUR
        if (straight <= WALK_LIMIT_KM) {
            return TripLeg(max(1, ceil(road / WALK_KMH * 60).toInt()), road, TripTravelMode.WALK)
        }
        return TripLeg(ceil(road / DRIVE_KMH * 60).toInt() + DRIVE_OVERHEAD, road, TripTravelMode.DRIVE)
    }

    fun clock(text: String?): Int? {
        if (text == null || text.length != 5 || text[2] != ':') return null
        val hours = text.substring(0, 2).toIntOrNull() ?: return null
        val mins = text.substring(3).toIntOrNull() ?: return null
        if (hours !in 0..23 || mins !in 0..59) return null
        return hours * 60 + mins
    }

    fun text(minutes: Int): String {
        val day = dayMinutes(minutes)
        return "%02d:%02d".format(Locale.ROOT, day / 60, day % 60)
    }

    fun day(stops: List<CityTrip.Stop>, startsAt: Int?, stay: TripPoint?): TripDayTimeline {
        val first = startsAt ?: DEFAULT_START
        var now = first
        var previous = stay
        val shown = stops.map { stop ->
            val here = TripPoint(stop.lat, stop.lng)
            val travel = previous?.let { leg(it, here) }
            val arrival = now + (travel?.minutes ?: 0)
            val fixedAt = clock(stop.time)?.let { if (it < AFTER_MIDNIGHT && arrival - it > 12 * 60) it + 24 * 60 else it }
            val opens = fixedAt ?: stop.slot?.let { slotOpens[it] } ?: 0
            val begins = max(arrival, opens)
            val length = minutes(stop)
            val night = stop.category?.let { it in nightCategories } == true
            now = begins + length
            previous = here
            TripTimelineStop(
                stop = stop,
                leg = travel,
                start = begins,
                minutes = length,
                late = begins > if (night) LAST_NIGHT_START else LAST_START,
                wait = begins - arrival,
                missed = fixedAt?.let { arrival > it } ?: false,
            )
        }
        return TripDayTimeline(first, shown)
    }
}

fun CityTrip.Stop.mapPlace(city: String): MapPlace = MapPlace(
    source = itemId?.let { MapPlace.Source.Saved(it) } ?: MapPlace.Source.Discover("trip-stop:$id"),
    name = name,
    lat = lat,
    lng = lng,
    appleId = appleId,
    city = if (itemId == null) city else null,
    category = category,
)

val CityTrip.Stop.emoji: String? get() = MapPinEmoji.of(mapPlace(""))
