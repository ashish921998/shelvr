package app.shelvr.kit.city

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
        val distance = CityPlace.km(lat, lng, other.lat, other.lng)
        if (slot == other.slot || (source == "suggested" && other.source == "suggested") || distance > 1.5) return false
        if (appleId != null && other.appleId != null) return appleId != other.appleId
        if (distance > 0.3) return true
        if (CityPlace.key(name) == CityPlace.key(other.name)) return false
        return !containsRun(words(name), words(other.name))
    }

    companion object {
        internal fun words(name: String): List<String> =
            CityPlace.stripMarks(name).lowercase(java.util.Locale.ROOT)
                .filter { it !in "'’ʼ" }
                .split(Regex("[^\\p{L}\\p{N}]+"))
                .filter { it.isNotEmpty() }

        internal fun containsRun(a: List<String>, b: List<String>): Boolean {
            val (short, long) = if (a.size <= b.size) a to b else b to a
            if (short.isEmpty()) return false
            return (0..long.size - short.size).any { index -> long.subList(index, index + short.size) == short }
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
                compareBy<Int> { CityPlace.km(stops[it].lat, stops[it].lng, kept.lat, kept.lng) }.thenBy { it },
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
    val days: List<List<Stop>>,
    val unplanned: List<Stop>,
) {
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
    )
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
