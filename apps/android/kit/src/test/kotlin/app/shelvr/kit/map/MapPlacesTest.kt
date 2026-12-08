package app.shelvr.kit.map

import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private val json = Json { ignoreUnknownKeys = true }

private fun saved(text: String): List<MapPlace> = json.decodeFromString<List<SavedRow>>(text).map { it.place }

private fun discover(text: String): List<MapPlace> = json.decodeFromString<List<DiscoverRow>>(text).map { it.place }

private fun visits(text: String): List<MapVisit> = json.decodeFromString(text)

internal fun fixture(name: String): String = requireNotNull(object {}.javaClass.classLoader.getResource(name)).readText()

class MapPlacesTest {
    @Serializable
    private data class Golden(
        val saved: List<SavedRow>,
        val discover: List<DiscoverRow>,
        val visits: List<MapVisit>,
        val beside: List<String>,
        val went: List<String>,
        val emoji: List<String?>,
    )

    @Test
    fun mapPlaceRulesMatchExpo() {
        val golden = json.decodeFromString<Golden>(fixture("map-places.json"))
        val saved = golden.saved.map { it.place }
        val scene = MapScene(saved, golden.discover.map { it.place }, golden.visits, MapFilters())
        val discoverIds = scene.visible.mapNotNull { (it.source as? MapPlace.Source.Discover)?.placeId }
        assertEquals(golden.beside, discoverIds)
        assertEquals(golden.emoji, saved.map(MapPinEmoji::of))
        assertEquals(golden.went, golden.saved.zip(saved).filter { it.second.id in scene.visited }.map { it.first.itemId })
    }

    @Test
    fun mapShowsSixCategoriesInStableOrderWhenTheyHaveMatches() {
        val places = PlaceKind.entries.reversed().map { kind ->
            MapPlace(MapPlace.Source.Saved(kind.raw), kind.raw, 0.0, 0.0, kinds = listOf(kind))
        }
        val scene = MapScene(places, emptyList(), emptyList(), MapFilters())
        assertEquals(
            listOf(PlaceKind.FOOD, PlaceKind.COFFEE, PlaceKind.ACTIVITIES, PlaceKind.DRINKS, PlaceKind.DESSERT, PlaceKind.SHOPPING),
            scene.chips,
        )
        assertEquals(listOf(PlaceKind.SHOPPING), MapScene(places, emptyList(), emptyList(), MapFilters(search = "shopping")).chips)
        val sparse = places.filter { it.kinds == listOf(PlaceKind.SHOPPING) }
        val selected = MapScene(sparse, emptyList(), emptyList(), MapFilters(kinds = setOf(PlaceKind.DESSERT)))
        assertEquals(listOf(PlaceKind.DESSERT, PlaceKind.SHOPPING), selected.chips)
        assertTrue(selected.visible.isEmpty())
    }

    @Test
    fun nameMatchesAppearAheadOfCityMatchesBeforeTruncation() {
        val rows = (1..6).joinToString(",", "[", "]") { i ->
            """{"itemId":"$i","name":"${if (i == 6) "Café Berlin" else "Spot"}","city":"Cafe town","lat":0,"lng":0,"kinds":[]}"""
        }
        val scene = MapScene(saved(rows), emptyList(), emptyList(), MapFilters(search = "cafe"))
        assertEquals(listOf("6", "1", "2", "3", "4"), scene.visible.take(5).map { (it.source as MapPlace.Source.Saved).itemId })
    }

    @Test
    fun separateAppleVenuesAtTheSameCoordinatesHaveIndependentVisitState() {
        val places = saved(
            """[{"itemId":"same","appleId":"A","name":"Market","lat":1,"lng":2,"kinds":[]},
            {"itemId":"same","appleId":"B","name":"Market","lat":1,"lng":2,"kinds":[]}]""",
        )
        val marks = visits("""[{"key":"market","spots":[{"appleId":"A","lat":1,"lng":2}]}]""")
        assertNotEquals(places[0].id, places[1].id)
        assertEquals(setOf(places[0].id), MapVisit.visitedIds(marks, places))
    }

    @Test
    fun modifierLetterApostrophesRemainInLegacyVisitKeys() {
        assertEquals("kaʼacafe", Text.key("Kaʼa Café"))
        assertEquals("latelier", Text.key("L’Atelier"))
        assertEquals("ab", Text.key("a‌b"))
        assertEquals(listOf("kaa", "cafe"), Text.words("Kaʼa Café"))
    }

    @Test
    fun openingWithAnActiveSearchFitsTheMatchingCityWhenSavedDataArrives() {
        val places = saved(
            """[{"itemId":"one","name":"A","city":"Paris","lat":48,"lng":2,"kinds":[]},
            {"itemId":"two","name":"B","city":"Paris","lat":48,"lng":2,"kinds":[]},
            {"itemId":"three","name":"C","city":"Tokyo","lat":35,"lng":139,"kinds":[]}]""",
        )
        val search = MapFilters(search = "Tokyo")
        assertNull(MapScene(null, emptyList(), emptyList(), search).opening)
        assertEquals(listOf("Tokyo"), MapScene(places, emptyList(), emptyList(), search).opening?.map { it.city })
        assertNull(MapScene(places, emptyList(), emptyList(), MapFilters(search = "Nowhere")).opening)
        assertEquals(listOf("Paris", "Paris"), MapScene(places, emptyList(), emptyList(), MapFilters()).opening?.map { it.city })
    }

    @Test
    fun visitFiltersHideDiscoverAndFallBackToAllWhenNoSavedPlaceIsVisited() {
        val own = saved(
            """[{"itemId":"one","name":"Market","lat":1,"lng":2,"kinds":["food"]},
            {"itemId":"two","name":"Bakery","lat":5,"lng":6,"kinds":["dessert"]}]""",
        )
        val nearby = discover("""[{"_id":"three","appleId":"apple-three","name":"Cafe","city":"Paris","lat":3,"lng":4,"kinds":["coffee"]}]""")
        val marks = visits("""[{"key":"market"}]""")

        val went = MapScene(own, nearby, marks, MapFilters(went = WentFilter.WENT))
        assertTrue(went.showsWentSwitch)
        assertEquals(WentFilter.WENT, went.filters.went)
        assertEquals(listOf(own[0]), went.visible)
        assertEquals(listOf(own[0]), went.opening)
        assertEquals(listOf(PlaceKind.FOOD), went.chips)

        assertEquals(listOf(own[1]), MapScene(own, nearby, marks, MapFilters(went = WentFilter.WANT)).visible)

        val collapsed = MapScene(own, nearby, emptyList(), MapFilters(went = WentFilter.WENT))
        assertFalse(collapsed.showsWentSwitch)
        assertEquals(WentFilter.ALL, collapsed.filters.went)
        assertEquals(own + nearby, collapsed.visible)
    }

    @Test
    fun typedMapRowsSkipUnknownKindsAndRequireSourceFields() {
        val place = saved("""[{"itemId":"save","name":"Cafe","lat":1,"lng":2,"kinds":["coffee","future-kind"]}]""").single()
        assertEquals(MapPlace.Source.Saved("save"), place.source)
        assertEquals(listOf(PlaceKind.COFFEE), place.kinds)
        assertThrows(SerializationException::class.java) {
            discover("""[{"_id":"place","name":"Cafe","lat":1,"lng":2,"kinds":["coffee"]}]""")
        }
        assertThrows(SerializationException::class.java) { visits("[{}]") }
    }

    @Test
    fun catalogSearchUsesSharedIdentityAndKeepsTheOwnersSave() {
        val catalog = MapPlace(MapPlace.Source.Discover("shared"), "Tea House", 25.0, 121.0, city = "Taipei", kinds = listOf(PlaceKind.COFFEE))
        assertEquals("discover:shared", catalog.id)
        assertEquals(listOf(catalog), MapPlace.search(listOf(catalog), listOf(catalog), "tea house"))

        val branches = discover(
            """[{"_id":"north","name":"Tea House","city":"Taipei","lat":25.0001,"lng":121,"appleId":"tea","kinds":["coffee"]},
            {"_id":"south","name":"Tea House","city":"Taipei","lat":24.9999,"lng":121,"appleId":"different","kinds":["coffee"]}]""",
        )
        assertEquals(listOf(catalog) + branches, MapPlace.search(branches, listOf(catalog), "tea house"))
        assertEquals(listOf(catalog), MapScene(emptyList(), branches, emptyList(), MapFilters(search = "tea-house"), listOf(catalog)).visible)

        val personal = saved("""[{"itemId":"private","name":"Tea House","city":"Taipei","lat":25,"lng":121,"appleId":"tea","kinds":["coffee"]}]""")
        assertEquals(personal, MapScene(personal, emptyList(), emptyList(), MapFilters(search = "tea-house"), listOf(branches[0])).visible)

        val unkeyed = saved("""[{"itemId":"unkeyed","name":"Tea House","city":"Taipei","lat":25,"lng":121,"kinds":["coffee"]}]""")
        assertEquals(unkeyed + branches[0], MapScene(unkeyed, emptyList(), emptyList(), MapFilters(search = "tea house"), listOf(branches[0])).visible)
    }

    @Test
    fun areaRowsDecodeThePlacesAndCompleteness() {
        val area = MapRows.area(
            json.parseToJsonElement(
                """{"places":[{"_id":"p","name":"Cafe","appleId":"a","city":"Lisbon","lat":38.7,"lng":-9.1,"kinds":["coffee"],"extra":1}],"complete":false}""",
            ),
        )
        assertFalse(area.complete)
        assertEquals("discover:p", area.places.single().id)
        assertEquals(mapOf("box" to mapOf("west" to -1.0, "south" to -2.0, "east" to 3.0, "north" to 4.0)), MapRows.areaArgs(DiscoverBox(-1.0, -2.0, 3.0, 4.0)))
    }

    @Test
    fun catalogRowsDecodeOptionalFieldsAndOvertureSource() {
        val rows = """[
            {"_id":"o","name":"Tea House","city":"Taipei","lat":25,"lng":121,"kinds":["coffee"],"source":"overture","extra":1},
            {"_id":"c","name":"Tea Bar","city":"Taipei","lat":25.1,"lng":121.1,"appleId":"a","kinds":[],"features":["matcha"]}
        ]"""
        val catalog = MapRows.catalog(json.parseToJsonElement(rows))
        assertTrue(catalog.includesOverture)
        assertEquals(listOf("discover:o", "discover:c"), catalog.places.map { it.id })
        assertNull(catalog.places[0].appleId)
        assertEquals(listOf(PlaceKind.COFFEE), catalog.places[0].kinds)
        assertEquals(MapPlace.Source.Discover("c", listOf("matcha")), catalog.places[1].source)
        assertFalse(MapRows.catalog(json.parseToJsonElement(rows.replace(",\"source\":\"overture\"", ""))).includesOverture)
        assertEquals(mapOf("text" to "tea"), MapRows.catalogArgs("tea"))
    }

    @Test
    fun catalogQueryIsTheTrimmedSearchUnlessAVisitFilterNarrowsThePlaces() {
        val none = emptySet<String>()
        val visited = setOf("saved-apple:a")
        assertEquals("tea house", MapRows.catalogQuery(MapFilters(search = "  tea house \n"), none))
        assertNull(MapRows.catalogQuery(MapFilters(search = "   "), none))
        assertNull(MapRows.catalogQuery(MapFilters(search = "tea", went = WentFilter.WENT), visited))
        assertEquals("tea", MapRows.catalogQuery(MapFilters(search = "tea", went = WentFilter.WENT), none))
        assertEquals("tea", MapRows.catalogQuery(MapFilters(search = "tea", kinds = setOf(PlaceKind.FOOD)), visited))
        assertNull(MapRows.catalogQuery(MapFilters(search = "tea", went = WentFilter.WENT), null))
        assertNull(MapRows.catalogQuery(MapFilters(search = "tea", went = WentFilter.WANT), null))
        assertEquals("tea", MapRows.catalogQuery(MapFilters(search = "tea"), null))
    }
}
