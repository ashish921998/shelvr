package app.shelvr.kit.passport

import app.shelvr.kit.city.fixture
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PassportTest {
    private fun stamp(name: String, city: String?, country: String? = null, backfilled: Boolean = false) =
        PassportStamp(key = name, name = name, city = city, countryCode = country, visitedAt = 1000.0, backfilled = backfilled)

    @Test
    fun groupsInPassportOrderWithWaitingCitiesLast() {
        val stamps = listOf(stamp("A", null), stamp("B", "  SAN  Francisco "), stamp("C", "San Francisco"))
        val rows = listOf(
            PassportCompletion("San Francisco", 2, 3),
            PassportCompletion("Paris", 0, 1),
            PassportCompletion("Lisbon", 1, 2),
        )
        val sections = PassportSection.sections(stamps, rows)
        assertEquals(listOf("san francisco", "lisbon", "", "paris"), sections.map { it.id })
        assertEquals("San Francisco", sections.first().city)
        assertEquals(listOf("B", "C"), sections.first().places.map { it.name })
    }

    @Test
    fun cityStampsMatchAliasesOnlyInTheirCountry() {
        val stamps = listOf(stamp("A", "Lisboa", "PT"), stamp("B", "Paris", "US"))
        val cityStamps = listOf("lisbon", "paris", "lisbon", "unknown").map {
            PassportCityStamp(it, if (it == "lisbon") "PT" else "FR", 1000.0)
        }
        assertEquals(StampCity.Counts(3, 3), StampCity.counts(stamps, cityStamps))
    }

    @Test
    fun shareCardKeepsFirstSixAndSkipsBackfilledDates() {
        val places = (1..8).map { stamp(it.toString(), "Roma", backfilled = it < 3) }
        val section = PassportSection.sections(places, emptyList()).first()
        assertEquals(listOf("1", "2", "3", "4", "5", "6"), section.cardPlaces.map { it.name })
        assertEquals(1000L, section.monthMillis)
    }

    @Test
    fun matchingCityStampsHeadSectionsAndNamesakesStaySeparate() {
        val stamps = listOf(stamp("A", "Lisboa", "PT"), stamp("B", "Paris", "US"))
        val cities = listOf(PassportCityStamp("lisbon", "PT", 1.0), PassportCityStamp("paris", "FR", 1.0))
        val pages = PassportPages.of(stamps, emptyList(), cities)
        assertEquals(listOf("lisbon", null), pages.sections.map { it.cityStamp?.id })
        assertEquals(listOf("paris"), pages.standalone.map { it.id })
    }

    @Serializable
    private data class SectionsVector(
        val stamps: List<PassportStamp>,
        val completion: List<PassportCompletion>,
        val cities: List<PassportCityStamp>,
        val expected: Expected,
    ) {
        @Serializable
        data class Expected(val sections: List<Section>, val standalone: List<String>, val counts: Counts)

        @Serializable
        data class Section(val city: String?, val places: List<String>, val total: Int?, val cityStamp: String?)

        @Serializable
        data class Counts(val cities: Int, val countries: Int)
    }

    @Test
    fun passportSectionsMatchTheExpoVector() {
        val vector = fixture<SectionsVector>("passport-sections.json")
        val pages = PassportPages.of(vector.stamps, vector.completion, vector.cities)
        assertEquals(
            vector.expected.sections,
            pages.sections.map { SectionsVector.Section(it.city, it.places.map { place -> place.name }, it.completion?.total, it.cityStamp?.id) },
        )
        assertEquals(vector.expected.standalone, pages.standalone.map { it.id })
        val counts = StampCity.counts(vector.stamps, vector.cities)
        assertEquals(vector.expected.counts, SectionsVector.Counts(counts.cities, counts.countries))
    }

    @Serializable
    private data class StoryVector(val stamps: List<PassportStamp>, val cities: List<PassportCityStamp>, val expected: Expected) {
        @Serializable
        data class Expected(
            val places: Int,
            val cities: Int,
            val countries: Int,
            val more: Int,
            val photos: List<String>,
            val cityNames: List<String>,
            val fromReels: Boolean,
        )
    }

    @Test
    fun passportStoryMatchesTheExpoVector() {
        val vector = fixture<StoryVector>("passport-story.json")
        val story = PassportStory.of(vector.stamps, vector.cities) { "Lisboa" }
        val expected = vector.expected
        assertEquals(expected.places, story.places)
        assertEquals(expected.cities, story.cities)
        assertEquals(expected.countries, story.countries)
        assertEquals(expected.photos, story.photos.map { it.name })
        assertEquals(expected.cityNames, story.cityNames)
        assertEquals(expected.more, story.more)
        assertEquals(expected.fromReels, story.fromReels)
    }

    @Test
    fun stampCatalogLooksAreDistinctEnough() {
        val catalog = StampCity.catalog
        assertEquals(25, catalog.size)
        assertTrue(catalog.all { it.look.ink in 0 until 6 })
        val shared = catalog.groupBy { it.look }.values.filter { it.size > 1 }
        assertTrue(shared.size <= 1)
        assertTrue(shared.all { it.size == 2 })
        catalog.zipWithNext().forEach { (a, b) -> assertNotEquals(a.look.ink, b.look.ink) }
        val byId = catalog.associate { it.id to it.look }
        for ((a, b) in listOf("rome" to "milan", "rome" to "florence", "milan" to "florence")) {
            assertNotEquals(byId.getValue(a).ink, byId.getValue(b).ink)
            assertNotEquals(byId.getValue(a).shape, byId.getValue(b).shape)
        }
        for (group in catalog.groupBy { it.country }.values) assertEquals(group.size, group.map { it.look }.toSet().size)
        assertEquals("tripTeaser.cityLasVegas", StampCity.byId("las-vegas")?.labelKey)
    }

    @Test
    fun contourLoopsAreSeededAndClosed() {
        val loops = ContourLoops.loops(7u)
        assertEquals(loops, ContourLoops.loops(7u))
        assertNotEquals(loops, ContourLoops.loops(8u))
        assertEquals(ContourLoops.LOOP_COUNT, loops.size)
        assertTrue(loops.all { it.first() == it.last() && it.size == ContourLoops.POINT_COUNT + 1 })
    }

    @Test
    fun bookletOrdersCitiesByStampDateAndDropsUnknownsAndRepeats() {
        fun city(id: String, at: Double) = PassportCityStamp(id, "XX", at)
        assertEquals(
            listOf("cover", "lisbon", "rome", "paris"),
            BookletPage.pages(listOf(city("paris", 3000.0), city("lisbon", 1000.0), city("rome", 2000.0))).map { it.id },
        )
        val pages = BookletPage.pages(listOf(city("atlantis", 1.0), city("paris", 5000.0), city("paris", 2000.0)))
        assertEquals(listOf("cover", "paris"), pages.map { it.id })
        assertEquals(2000L, (pages[1] as BookletPage.City).stampedMillis)
        assertEquals(listOf("cover"), BookletPage.pages(emptyList()).map { it.id })
    }

    @Test
    fun removingAStampFromASaveUnmarksTheVisitAndAListStampUsesItsOwnCall() {
        val fromSave = PassportCalls.removeStamp(PassportStamp(key = "k", name = "Casa", itemId = "item", lat = 1.0, lng = 2.0, visitedAt = 1.0))
        assertEquals("placeVisits:setVisited", fromSave.name)
        assertEquals(mapOf("name" to "Casa", "spot" to mapOf("lat" to 1.0, "lng" to 2.0), "itemId" to "item", "visited" to false), fromSave.args)
        val fromList = PassportCalls.removeStamp(PassportStamp(key = "k", name = "Casa", visitedAt = 1.0))
        assertEquals("placeVisits:removeListStamp", fromList.name)
        assertEquals(mapOf("name" to "Casa"), fromList.args)
    }

    @Test
    fun passportLinksPointAtTheWebPageOrThePreviewScheme() {
        assertEquals("https://tryshelvr.app/passport/ab%2Fc", PassportCalls.passportUrl("ab/c", preview = false))
        assertEquals("shelvr-preview://passport-invite/abc", PassportCalls.passportUrl("abc", preview = true))
    }
}
