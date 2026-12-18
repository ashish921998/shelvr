package app.shelvr.kit.library

import org.junit.Assert.assertEquals
import org.junit.Test

class SaveSpotsTest {
    private val miamiNames = listOf(
        "Shelborne Hotel", "Carbone Vino", "Bouchon", "Claudie", "Casa Donna", "Four Seasons Surfside",
        "Venetian Causeway", "Vizcaya Museum & Gardens", "AnclaMiami", "Carbone", "Sunny's", "Venetian bridge", "O'Shamm",
        "Kibis Cane", "Joria Beach", "Bodhi", "Viscaya Museum",
    )

    private val miamiPins = listOf(
        "Shelborne Hotel", "Carbone Vino", "Bouchon", "Claudie", "Casa Donna", "Four Seasons Surfside",
        "Venetian Causeway", "Vizcaya Museum & Gardens", "AnclaMiami", "Carbone", "Sunny's", "Viscaya Museum",
    ).mapIndexed { index, name ->
        val vizcaya = name.startsWith("Vi") && name.contains("Museum")
        EditablePlace(name, "Miami", 25.7, if (vizcaya) -80.21 else -80.1 - index / 100.0, if (vizcaya) "vizcaya" else "p$index")
    }

    private fun listed(pins: List<EditablePlace>, names: List<String>): List<EditablePlace> {
        val pinned = pins.map { it.name.lowercase() }.toSet()
        return pins + names.filter { it.lowercase() !in pinned }.map { EditablePlace(it, "Miami") }
    }

    @Test
    fun aReelsSpotsCountOnceAcrossTheDetailAndTheMap() {
        val spots = SaveSpots.of(miamiPins, listed(miamiPins, miamiNames))
        assertEquals(11, spots.pins.size)
        assertEquals(spots.pins.size, spots.pins.mapNotNull { it.appleId }.toSet().size)
        assertEquals(listOf("Vizcaya Museum & Gardens"), spots.pins.filter { it.appleId == "vizcaya" }.map { it.name })
        assertEquals(listOf("Venetian bridge", "O'Shamm", "Kibis Cane", "Joria Beach", "Bodhi"), spots.unmapped)
        assertEquals(16, spots.count)
    }

    @Test
    fun aPlaceNamedTwoWaysIsNotUnmapped() {
        val pins = listOf(EditablePlace("AnclaMiami", "Miami", 1.0, 1.0))
        val names = listOf("AnclaMiami", "Ancla Miami", "Café Lúa", "cafe lua", "🌮", "🍣")
        assertEquals(listOf("Café Lúa", "🌮", "🍣"), SaveSpots.of(pins, listed(pins, names)).unmapped)
    }

    @Test
    fun onePlaceSavedUnderTwoNamesKeepsTheOneWithACity() {
        val pins = listOf(
            EditablePlace("Joe's Stone Crab", null, 25.76, -80.13, "I-JOE"),
            EditablePlace("Joe's Stone Crab Miami Beach", "Miami Beach", 25.76, -80.13, "I-JOE"),
        )
        val spots = SaveSpots.of(pins)
        assertEquals(listOf("Joe's Stone Crab Miami Beach"), spots.pins.map { it.name })
        assertEquals(emptyList<String>(), spots.unmapped)
    }

    @Test
    fun beforeThePlaceListArrivesAPinWithoutAPointStillCounts() {
        val pins = listOf(EditablePlace("Bouchon", "Miami", 1.0, 1.0), EditablePlace("Bodhi", "Miami"))
        val spots = SaveSpots.of(pins)
        assertEquals(listOf("Bouchon"), spots.pins.map { it.name })
        assertEquals(listOf("Bodhi"), spots.unmapped)
        assertEquals(2, spots.count)
        assertEquals(0, SaveSpots.of(emptyList(), emptyList()).count)
    }
}
