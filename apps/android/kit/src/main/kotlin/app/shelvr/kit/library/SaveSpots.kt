package app.shelvr.kit.library

import app.shelvr.kit.map.Text

data class SaveSpots(val pins: List<EditablePlace>, val unmapped: List<String>) {
    val count: Int get() = pins.size + unmapped.size

    companion object {
        fun of(pins: List<EditablePlace>, listed: List<EditablePlace>? = null): SaveSpots {
            val mapped = distinct(pins.filter { it.lat != null && it.lng != null })
            return SaveSpots(mapped, unmapped(listed ?: pins, mapped))
        }

        private fun unmapped(places: List<EditablePlace>, mapped: List<EditablePlace>): List<String> {
            val seen = (mapped + places.filter { it.lat != null && it.lng != null }).map { key(it.name) }.toMutableSet()
            return places.filter { it.lat == null || it.lng == null }.map { it.name }.filter { seen.add(key(it)) }
        }

        private fun distinct(pins: List<EditablePlace>): List<EditablePlace> {
            val kept = mutableListOf<EditablePlace>()
            val at = mutableMapOf<List<Any?>, Int>()
            for (pin in pins) {
                val id = pin.appleId?.let { listOf("apple", it) } ?: listOf(key(pin.name), pin.city?.lowercase(), pin.lat, pin.lng)
                val index = at[id]
                if (index == null) {
                    at[id] = kept.size
                    kept += pin
                } else if (kept[index].city == null && pin.city != null) {
                    kept[index] = pin
                }
            }
            return kept
        }

        private fun key(name: String): String = Text.key(name).ifEmpty { name }
    }
}
