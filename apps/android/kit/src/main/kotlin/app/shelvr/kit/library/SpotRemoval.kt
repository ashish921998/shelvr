package app.shelvr.kit.library

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.serialization.Serializable

@Serializable
data class StagedPin(val place: EditablePlace, val otherVenues: List<String>)

object SpotRemoval {
    fun stage(pin: EditablePlace, among: List<EditablePlace>): StagedPin {
        if (pin.appleId != null) return StagedPin(pin, emptyList())
        val venues = among.mapNotNull { other -> other.appleId.takeIf { other.name == pin.name && other.lat == pin.lat && other.lng == pin.lng } }
        return StagedPin(pin, venues)
    }

    fun samePin(place: EditablePlace, staged: StagedPin): Boolean {
        val removed = staged.place
        removed.appleId?.let { return place.appleId == it }
        return place.name == removed.name && place.lat == removed.lat && place.lng == removed.lng &&
            place.appleId?.let { it in staged.otherVenues } != true
    }

    fun kept(places: List<EditablePlace>, removing: List<StagedPin>): List<EditablePlace> {
        fun labels(pin: EditablePlace) = places.filter { it.lat == null && label(it, pin) }
        fun otherBranches(place: EditablePlace, pin: EditablePlace): Boolean =
            split(pin.name).second.isEmpty() && branch(place, pin).isNotEmpty() &&
                labels(pin).map { branch(it, pin) }.filter { it.isNotEmpty() }.toSet().size > 1
        return places.filter { place ->
            removing.none { staged ->
                samePin(place, staged) || place.lat == null && label(place, staged.place) && !otherBranches(place, staged.place)
            }
        }
    }

    suspend fun write(
        removed: List<StagedPin>,
        list: suspend () -> SavePlaces?,
        save: suspend (List<EditablePlace>, String) -> Unit,
    ): Boolean {
        repeat(2) {
            if (!currentCoroutineContext().isActive) return false
            try {
                val current = list()?.takeIf { it.ready } ?: return@repeat
                val places = kept(current.places, removed)
                if (places != current.places) save(places, current.version)
                return true
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
            }
        }
        return false
    }

    private fun branch(entry: EditablePlace, removed: EditablePlace): String {
        val area = split(entry.name.lowercase()).second
        val city = removed.city ?: return area
        if (key(area) == key(city)) return ""
        return withoutCitySuffix(area, city) ?: area
    }

    private fun label(entry: EditablePlace, removed: EditablePlace): Boolean {
        val place = split(entry.name.lowercase())
        val pin = split(removed.name.lowercase())
        if (place.first != pin.first) return false
        fun inPinCity(city: String?): Boolean {
            if (city == null) return false
            return removed.city?.let { key(city) == key(it) } ?: true
        }
        val area = removed.city?.let { withoutCitySuffix(place.second, it) }
        if (pin.second.isNotEmpty()) {
            val city = entry.city
            val pinCity = removed.city
            if (city != null && pinCity != null && key(city) != key(pinCity)) return false
            return pin.second == (area ?: place.second)
        }
        return inPinCity(entry.city) || removed.city != null && (area != null || inPinCity(place.second.ifEmpty { null }))
    }

    private fun split(value: String): Pair<String, String> {
        val parts = value.split(",")
        return parts[0].trim() to parts.drop(1).joinToString(",").trim()
    }

    private fun withoutCitySuffix(place: String, city: String): String? {
        val suffix = city.trim().lowercase()
        if (suffix.isEmpty() || !place.lowercase().endsWith(suffix)) return null
        val head = place.dropLast(suffix.length).trimEnd()
        if (!head.endsWith(",")) return null
        return head.dropLast(1).trim().ifEmpty { null }
    }

    private fun key(value: String): String = value.trim().split(Regex("\\s+")).joinToString(" ").lowercase()
}
