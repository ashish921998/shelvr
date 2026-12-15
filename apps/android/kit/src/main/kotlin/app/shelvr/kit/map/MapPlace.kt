package app.shelvr.kit.map

import kotlin.math.floor

data class MapPlace(
    val source: Source,
    val name: String,
    val lat: Double,
    val lng: Double,
    val appleId: String? = null,
    val city: String? = null,
    val category: String? = null,
    val cuisine: String? = null,
    val kinds: List<PlaceKind> = emptyList(),
    val todayHours: PlaceDayHours? = null,
) {
    sealed interface Source {
        data class Saved(val itemId: String) : Source

        data class Discover(val placeId: String, val features: List<String> = emptyList()) : Source
    }

    val id: String
        get() = when (source) {
            is Source.Saved -> if (appleId != null) "saved-apple:$appleId" else "${source.itemId}:$name:$lat:$lng"
            is Source.Discover -> "discover:${source.placeId}"
        }

    val isSaved: Boolean get() = source is Source.Saved

    private val features: List<String> get() = (source as? Source.Discover)?.features.orEmpty()

    private fun catalogRepresentative(candidates: List<MapPlace>): MapPlace? =
        candidates.firstOrNull { it.id == id || (appleId != null && it.appleId == appleId) }

    companion object {
        fun combined(saved: List<MapPlace>, discover: List<MapPlace>): List<MapPlace> {
            val appleIds = saved.mapNotNull { it.appleId }.toSet()
            val bands = saved.groupBy { floor(it.lat * 100).toInt() }
            return saved + discover.filter { place ->
                if (place.appleId != null && place.appleId in appleIds) return@filter false
                val band = floor(place.lat * 100).toInt()
                ((band - 1)..(band + 1)).none { k -> bands[k]?.any { PlaceIdentity.nearNamesake(it.name, it.lat, it.lng, place.name, place.lat, place.lng) } == true }
            }
        }

        fun search(local: List<MapPlace>, catalog: List<MapPlace>, query: String): List<MapPlace> {
            val nearby = search(local, query)
            if (catalog.isEmpty()) return nearby
            val personal = local.filter { it.isSaved }
            val shared = local.filter { !it.isSaved } + catalog.filter { it.appleId != null }
            val indexed = catalog.map { hit ->
                hit.catalogRepresentative(personal) ?: hit.catalogRepresentative(shared) ?: hit
            }
            val found = nearby.filter { it.isSaved } + indexed + nearby.filter { !it.isSaved }
            val ids = mutableSetOf<String>()
            return (found.filter { it.isSaved } + found.filter { !it.isSaved }).filter { ids.add(it.id) }
        }

        fun search(entries: List<MapPlace>, query: String): List<MapPlace> {
            val words = Text.whitespaceWords(Text.folded(query))
            if (words.isEmpty()) return if (query.isBlank()) entries else emptyList()
            val phrase = words.joinToString(" ")
            val groups = List(4) { mutableListOf<MapPlace>() }
            for (place in entries) {
                val text = Text.folded((listOf(place.name, place.city.orEmpty()) + place.features).joinToString(" "))
                if (!words.all { text.contains(it) }) continue
                val startsWithQuery = Text.folded(place.name).startsWith(phrase)
                groups[(if (place.isSaved) 0 else 2) + (if (startsWithQuery) 0 else 1)] += place
            }
            return groups.flatten()
        }
    }
}
