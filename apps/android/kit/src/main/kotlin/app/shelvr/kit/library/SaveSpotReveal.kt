package app.shelvr.kit.library

import java.text.Normalizer

sealed interface SaveSpotReveal {
    data object Finding : SaveSpotReveal

    data object Map : SaveSpotReveal

    data class Spots(val city: String, val pins: List<EditablePlace>) : SaveSpotReveal

    companion object {
        fun result(save: LibrarySave?, loaded: Boolean, waited: Double, readyFor: Double): SaveSpotReveal {
            if (save == null) return if (loaded || waited >= 25) Map else Finding
            if (save.status == "failed" || save.status == "unavailable") return Map
            if (save.status != "ready") return if (waited >= 25) Map else Finding
            val pins = save.placePins.orEmpty().filter { it.lat != null && it.lng != null && !address(it.name) }
            val named = pins.mapNotNull { it.city }
            val counts = named.groupingBy(::key).eachCount()
            val city = named.firstOrNull { counts[key(it)] == counts.values.maxOrNull() } ?: save.cities?.firstOrNull()
            if (city != null) {
                val single = save.cities.orEmpty().size <= 1
                val here = pins.filter { pin -> pin.city?.let { key(it) == key(city) } ?: single }
                if (here.isNotEmpty()) return Spots(city, here)
            }
            return if (save.cities.isNullOrEmpty() || readyFor >= 10) Map else Finding
        }

        fun skipReason(save: LibrarySave?, loaded: Boolean): String = when {
            save == null -> if (loaded) "missing" else "timeout"
            save.status == "failed" || save.status == "unavailable" -> "failed"
            save.status == "ready" -> "no_place"
            else -> "timeout"
        }

        private fun key(value: String): String = value.trim().split(Regex("\\s+")).joinToString(" ").lowercase()

        private fun address(name: String): Boolean {
            val folded = Normalizer.normalize(name, Normalizer.Form.NFKD).replace(Regex("\\p{M}"), "")
            val words = folded.lowercase().filterNot { it in "'’ʼ" }.split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }
            val first = words.firstOrNull() ?: return false
            if (words.last() in listOf("burger", "burgers", "cafe", "bar", "restaurant", "bakery")) return false
            val prefixes = listOf("calle", "rue", "via", "strasse")
            val suffixes = listOf("street", "st", "road", "rd", "avenue", "ave", "lane", "ln", "boulevard", "blvd", "drive", "dr")
            val number = Regex("^#?[0-9]").containsMatchIn(name)
            return number && words.any { it in prefixes || it in suffixes } || words.size > 2 && first in prefixes
        }
    }
}
