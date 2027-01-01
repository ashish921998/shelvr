package app.shelvr.kit.social

import app.shelvr.kit.city.PlanLink
import app.shelvr.kit.city.decode
import app.shelvr.kit.city.fixture
import app.shelvr.kit.links.AppLink
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SharedListTest {
    @Test
    fun sharingASavedBranchSendsTheSelectedPoint() {
        val place = ListSavePlace("save", "Cafe Uno", "Lisbon", lat = 38.75, lng = -9.14)
        val point = mapOf("lat" to place.lat, "lng" to place.lng)
        assertEquals(point, SocialCalls.addSaved(place, "list").args["location"])
        assertEquals(
            point + ("appleId" to "B"),
            SocialCalls.addSaved(place.copy(appleId = "B"), "list").args["location"],
        )
    }

    @Test
    fun aMembersWentFlagBelongsOnlyToThatMember() {
        val row = decode<SharedListDetail>(
            """
            {"_id":"list","name":"Lisbon","inviteToken":"abc","isOwner":false,"covered":true,
            "cities":["Lisbon"],"members":[],"places":[
            {"_id":"a","name":"A","city":"Lisbon","isNew":false,"addedByYou":false,"wentBy":[{"isYou":false}]},
            {"_id":"b","name":"B","city":"Lisbon","isNew":false,"addedByYou":true,"wentBy":[{"isYou":true}]},
            {"_id":"c","name":"C","city":"Lisbon","visitedAt":1,"isNew":false,"addedByYou":false}]}
            """,
        )
        assertEquals("shelvr-preview://list-invite/abc", row.inviteUrl(preview = true))
        assertEquals(listOf(false, true, false), row.places.map { it.went })
        assertEquals(listOf(false, true, true), row.places.map { it.wentForPlanning })
        assertEquals(listOf("list-invite", "abc"), AppLink.parse(row.inviteUrl(preview = false))?.path)
        assertEquals(listOf("list-invite", "abc"), AppLink.parse(row.inviteUrl(preview = true))?.path)
    }

    @Test
    fun remoteSearchRecognizesANearbyNamesakeWithOneAppleId() {
        val place = decode<SharedListDetail.Place>(
            """{"_id":"one","name":"Santa Joana","city":"Lisboa","addedByYou":true,"isNew":false,"itemId":"save","lat":38.721,"lng":-9.14}""",
        )
        assertTrue(place.matches("Locke de Santa Joana", 38.72, -9.14, "A-1", null))
        assertFalse(place.matches("Santa Joana", 38.8, -9.14, "A-1", null))
    }

    @Test
    fun listPlansCarryTheListAndChosenCityIntoBothPlanners() {
        for (trip in listOf(false, true)) {
            val link = PlanLink.parse(SharedListDetail.planLink(trip, "Rio + São Paulo", "list"))!!
            assertEquals(listOf(if (trip) "new-trip" else "go-out"), link.path)
            assertEquals("Rio + São Paulo", link.value("city"))
            assertEquals("list", link.value("listId"))
        }
    }

    @Test
    fun theOpenCityIsTheChosenOneThenTheFirstWithNewPlaces() {
        val row = decode<SharedListDetail>(
            """
            {"_id":"list","name":"Trip","inviteToken":"t","isOwner":true,"covered":true,
            "cities":["Lisbon","Porto"],"members":[],"places":[
            {"_id":"a","name":"A","city":"porto","isNew":true,"addedByYou":false}]}
            """,
        )
        assertEquals("Porto", row.selectedCity(null))
        assertEquals("Lisbon", row.selectedCity("Lisbon"))
        assertEquals("Porto", row.selectedCity("Madrid"))
        assertEquals(listOf("a"), row.places("Porto").map { it.id })
    }

    @Serializable
    private data class Vector(val existing: SharedListDetail.Place, val candidate: Candidate, val matches: Boolean) {
        @Serializable
        data class Candidate(val name: String, val lat: Double, val lng: Double, val appleId: String? = null, val itemId: String? = null)
    }

    @Test
    fun sharedListPickerUsesServerPlaceIdentity() {
        for (vector in fixture<List<Vector>>("shared-list-place-identity.json")) {
            val candidate = vector.candidate
            assertEquals(
                vector.toString(),
                vector.matches,
                vector.existing.matches(candidate.name, candidate.lat, candidate.lng, candidate.appleId, candidate.itemId),
            )
        }
    }

    @Test
    fun aNewListNeedsANameUpToSixtyCharactersAndOneToFiveCities() {
        assertEquals(listOf("Lisbon", "Porto"), SocialCalls.cityNames(" Lisbon, ,Porto ,"))
        assertTrue(SocialCalls.canCreate("Weekend", listOf("Lisbon")))
        assertFalse(SocialCalls.canCreate("  ", listOf("Lisbon")))
        assertFalse(SocialCalls.canCreate("x".repeat(61), listOf("Lisbon")))
        assertFalse(SocialCalls.canCreate("Weekend", emptyList()))
        assertFalse(SocialCalls.canCreate("Weekend", List(6) { "City $it" }))
    }

    @Test
    fun pagedTripsKeepTheFirstAppearanceAcrossUpdates() {
        val page = decode<TripsPage>(
            """
            {"isDone":false,"continueCursor":"c","page":[
            {"_id":"a","city":"A","dayCount":2,"stopCount":1},
            {"_id":"b","city":"B","dayCount":4,"stopCount":8},
            {"_id":"b","city":"B","dayCount":4,"stopCount":8}]}
            """,
        )
        assertEquals(listOf("b"), page.newTrips(setOf("a")).map { it.id })
        assertEquals(listOf("a", "b"), TripsPage.rows(listOf(page, page)).map { it.id })
    }
}
