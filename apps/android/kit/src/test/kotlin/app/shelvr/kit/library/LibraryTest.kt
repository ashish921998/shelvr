package app.shelvr.kit.library

import java.time.ZoneOffset
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LibraryTest {
    private fun save(fields: String): LibrarySave =
        LibraryJson.decodeFromString("""{"_id":"a","_creationTime":1,$fields}""")

    @Test
    fun readsPagedSavesInDayAndReadingOrder() {
        val page = LibraryJson.decodeFromString<LibraryPage>(
            """
            {"page":[
              {"_id":"a","_creationTime":3000,"status":"ready","cities":["City"],"spaces":[]},
              {"_id":"b","_creationTime":2000,"status":"processing"},
              {"_id":"c","_creationTime":1000,"status":"ready"},
              {"_id":"d","_creationTime":0,"status":"failed"}
            ],"continueCursor":"next","isDone":false}
            """,
        )
        assertFalse(page.isDone)
        assertEquals("next", page.continueCursor)
        assertEquals(listOf("c", "d"), page.page.filter { it.needsReview }.map { it.id })
        assertEquals(listOf("b", "a", "c", "d"), LibrarySave.days(page.page, ZoneOffset.UTC).first().second.map { it.id })
    }

    @Test
    fun daysAreNewestFirstInTheGivenZone() {
        val day = 86_400_000.0
        val rows = listOf(0.0, day + 1, day * 2 - 1).mapIndexed { index, time ->
            save(""""status":"ready"""").copy(id = "$index", creationTime = time)
        }
        assertEquals(listOf(listOf("1", "2"), listOf("0")), LibrarySave.days(rows, ZoneOffset.UTC).map { (_, saves) -> saves.map { it.id } })
        assertEquals(listOf(listOf("2"), listOf("1"), listOf("0")), LibrarySave.days(rows, ZoneOffset.ofHours(-2)).map { (_, saves) -> saves.map { it.id } })
    }

    @Test
    fun namesFallBackFromTitleToSiteToHost() {
        assertEquals("Title", save(""""status":"ready","title":" Title ","siteName":"Site"""").name("Untitled"))
        assertEquals("Site", save(""""status":"ready","title":" ","siteName":"Site"""").name("Untitled"))
        assertEquals("www.example.com", save(""""status":"ready","url":"https://www.example.com/a"""").name("Untitled"))
        assertEquals("Untitled", save(""""status":"ready","url":"not a url"""").name("Untitled"))
    }

    @Test
    fun retryMatchesTheServerAndRespectsFreshProcessingRuns() {
        val now = 1_000_000.0
        assertFalse(save(""""status":"failed","failureReason":"not_found"""").canRetry(now))
        assertFalse(save(""""status":"failed","failureReason":"image_too_large"""").canRetry(now))
        assertTrue(save(""""status":"failed","failureReason":"error"""").canRetry(now))
        assertFalse(save(""""status":"processing","processingStartedAt":990000""").canRetry(now))
        assertTrue(save(""""status":"processing"""").canRetry(now))
        assertTrue(save(""""status":"ready","enrichment":"partial"""").canRetry(now))
    }

    @Serializable
    private data class Vectors(val now: Double, val saves: List<LibrarySave>, val expected: List<Boolean>)

    @Test
    fun retryMatchesTheGeneratedExpoAndServerAnswers() {
        val text = javaClass.classLoader.getResource("library-retry.json")!!.readText()
        val vectors = LibraryJson.decodeFromString<Vectors>(text)
        assertEquals(vectors.expected, vectors.saves.map { it.canRetry(vectors.now) })
    }

    @Test
    fun editingPlacesSendsEveryServerFieldAndOmitsAbsentValues() {
        val snapshot = LibraryJson.decodeFromString<SavePlaces>(
            """{"version":"v1","ready":true,"places":[{"name":"Place","appleId":"id","lat":1,"lng":2,"category":"Cafe"}]}""",
        )
        assertEquals("v1", snapshot.version)
        val fields = snapshot.places.single().arguments()
        assertFalse("city" in fields)
        assertEquals("id", fields["appleId"])
        assertEquals("Cafe", fields["category"])
        assertEquals(1.0, fields["lat"])
    }

    @Test
    fun placeSearchKeepsTheAreaForDisplayOnly() {
        val result = LibraryJson.decodeFromString<PlaceMatches>(
            """{"available":true,"places":[{"name":"Cafe","area":"Downtown","lat":1,"lng":2},{"name":"Bar","area":null}]}""",
        )
        val match = result.matches.first()
        assertEquals("Downtown", match.area)
        assertFalse("area" in match.place.arguments())
        assertNull(result.matches[1].area)
    }

    @Test
    fun placeEditsReplaceRemoveAndAddWithTheSearchedCity() {
        val original = SavePlaces("v1", true, listOf(EditablePlace("A", "Austin"), EditablePlace("B", "Austin")))
        assertFalse(PlaceEdits(original).changed)
        val edits = PlaceEdits(original)
            .choose(EditablePlace("C", lat = 1.0), " Dallas ", replacing = 0)
            .remove(1)
            .choose(EditablePlace("D"), "Austin", replacing = null)
        assertTrue(edits.changed)
        assertEquals(listOf("C" to "Dallas", "D" to "Austin"), edits.places.map { it.name to it.city })
        assertEquals(edits, LibraryJson.decodeFromString<PlaceEdits>(LibraryJson.encodeToString(PlaceEdits.serializer(), edits)))
        val arguments = edits.arguments("item")
        assertEquals("v1", arguments["version"])
        assertEquals(2, (arguments["places"] as List<*>).size)
        assertFalse(PlaceEdits.canSearch(" ", "cafe"))
        assertFalse(PlaceEdits.canSearch("Austin", " c "))
        assertTrue(PlaceEdits.canSearch("Austin", "ca"))
    }

    @Test
    fun searchKeepsOnlyResultsAndFailuresForTheDisplayedQuery() {
        val row = save(""""status":"ready"""")
        val cached = LibrarySearch.Items("coffee", listOf(row))
        assertEquals(LibrarySearch.Display.Items(listOf(row)), cached.display("coffee"))
        assertEquals(LibrarySearch.Display.Loading, cached.display("museum"))
        assertEquals(LibrarySearch.Display.Loading, LibrarySearch.Failure("museum").display("coffee"))
        assertEquals(LibrarySearch.Display.Failure, LibrarySearch.Failure("coffee").display("coffee"))
    }

    @Test
    fun cityPhotosPreferTheSaveThenTheCuratedPhotoAndDeduplicateTheServerFallback() {
        val own = "https://example.com/save.jpg"
        val remote = "https://example.com/city.jpg"
        val bundled = "file:///android_asset/library-city-austin.jpg"
        fun city(cover: String?, photo: String?) = LibraryCity("Austin", 1.0, 1.0, null, cover, photo)
        assertEquals(listOf(own, bundled, remote), city(own, remote).coverCandidates(bundled))
        assertEquals(listOf(bundled, remote), city(remote, remote).coverCandidates(bundled))
        assertEquals(listOf(own), city(own, null).coverCandidates(null))
        assertEquals("copenhagen", LibraryCity.coverName("København"))
        assertEquals("new-york", LibraryCity.coverName("New York City"))
        assertEquals("sao-paulo", LibraryCity.coverName("São Paulo"))
    }

    @Test
    fun citiesDecodeANullCover() {
        val cities = LibraryJson.decodeFromString<List<LibraryCity>>("""[{"city":"Austin","count":2,"placeCount":3,"cover":null}]""")
        assertEquals(3, cities.single().places)
        assertNull(cities.single().cover)
    }

    @Test
    fun anUnplacedToastFollowsOnlyALinkThatFinishedReadingWithoutAPlace() {
        val reading = save(""""status":"processing","type":"link"""")
        val note = save(""""status":"processing","type":"note"""").copy(id = "n")
        val before = UnplacedWatch.outcomes(listOf(reading, note))
        val failedNote = note.copy(status = "failed")
        assertNull(UnplacedWatch.finished(before, UnplacedWatch.outcomes(listOf(reading.copy(status = "ready", cities = listOf("Austin")), failedNote))))
        assertEquals("a", UnplacedWatch.finished(before, UnplacedWatch.outcomes(listOf(reading.copy(status = "ready"), failedNote))))
        val alreadyDone = UnplacedWatch.outcomes(listOf(reading.copy(status = "failed")))
        assertNull(UnplacedWatch.finished(alreadyDone, alreadyDone))
    }

    @Test
    fun theSearchResponseDecodesPlaceNames() {
        val rows = LibraryJson.decodeFromString<List<LibrarySave>>("""[{"_id":"a","_creationTime":0,"status":"ready","places":["Jo's"]}]""")
        assertEquals(listOf("Jo's"), rows.single().placeNames())
        assertEquals(listOf("Pin"), rows.single().copy(placePins = listOf(EditablePlace("Pin"))).placeNames())
    }

    @Test
    fun serverErrorCodesComeFromTheConvexErrorData() {
        assertEquals("pro_required", ServerError.code("""{"code":"pro_required","message":"Pro required"}"""))
        assertNull(ServerError.code("\"plain\""))
        assertNull(ServerError.code("not json"))
        assertNull(ServerError.code(null))
    }
}
