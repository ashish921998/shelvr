package app.shelvr.kit.map

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MapParityTest {
    @Serializable
    private data class Parity(
        val categories: Map<String, String>,
        val cuisines: Map<String, String>,
        val namesByCuisine: Map<String, List<String>>,
        val pins: List<Pin>,
        val places: List<Place>,
        val search: List<Search>,
        val reach: List<Reach>,
    )

    @Serializable
    private data class Pin(
        val name: String,
        val category: String? = null,
        val cuisine: String? = null,
        val emoji: String? = null,
        val kinds: List<String>? = null,
    )

    @Serializable
    private data class Place(val source: String, val name: String, val city: String, val features: List<String>? = null)

    @Serializable
    private data class Search(val query: String, val names: List<String>)

    @Serializable
    private data class Reach(val latitude: Double, val longitude: Double, val box: DiscoverBox, val expected: DiscoverBox)

    private val parity = Json.decodeFromString<Parity>(fixture("map-parity.json"))

    private fun glyph(name: String = "", category: String? = null, cuisine: String? = null, kinds: List<String> = emptyList()) =
        MapPinEmoji.of(
            MapPlace(MapPlace.Source.Saved("pin"), name, 0.0, 0.0, category = category, cuisine = cuisine, kinds = PlaceKind.parse(kinds)),
        )

    @Test
    fun mapGlyphsMatchExpoCategoriesCuisinesAndNames() {
        assertTrue(parity.categories.size > 30)
        for ((category, expected) in parity.categories) assertEquals(category, expected, glyph(category = category))
        for ((cuisine, expected) in parity.cuisines) assertEquals(cuisine, expected, glyph(category = "Restaurant", cuisine = cuisine))
        for ((cuisine, names) in parity.namesByCuisine) {
            for (name in names) assertEquals(name, parity.cuisines.getValue(cuisine), glyph(name))
        }
        for (pin in parity.pins) {
            assertEquals(pin.name, pin.emoji, glyph(pin.name, pin.category, pin.cuisine, pin.kinds.orEmpty()))
        }
    }

    @Test
    fun mapSearchOrderingMatchesExpo() {
        val places = parity.places.map { place ->
            val source = if (place.source == "own") MapPlace.Source.Saved(place.name) else MapPlace.Source.Discover(place.name, place.features.orEmpty())
            MapPlace(source, place.name, 0.0, 0.0, city = place.city)
        }
        for (row in parity.search) assertEquals("Query: ${row.query}", row.names, MapPlace.search(places, row.query).map { it.name })
    }

    @Test
    fun nearbyMapBoundsMatchExpo() {
        for (row in parity.reach) assertEquals(row.expected, row.box.includingNearby(row.latitude, row.longitude))
    }

    @Test
    fun multiCategoryPinSharesItsPreferredKindWithItsFallbackGlyph() {
        val venue = MapPlace(MapPlace.Source.Saved("fixture"), "Harbor House", 0.0, 0.0, kinds = listOf(PlaceKind.ACTIVITIES, PlaceKind.STAY))
        assertEquals(PlaceKind.STAY, MapPinEmoji.preferredKind(venue))
        assertEquals("🛏️", MapPinEmoji.of(venue))
    }
}
