package app.shelvr.kit.city

import app.shelvr.kit.library.LibraryCity
import java.net.URI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TripShareTest {
    @Test
    fun tripShareLinksPointAtTheDeploymentSite() {
        assertEquals(
            "https://quiet-otter-123.convex.site/trip/shared/abc123",
            TripShare.url(URI("https://quiet-otter-123.convex.cloud"), "abc123"),
        )
        assertNull(TripShare.url(URI("http://127.0.0.1:3210"), "abc123"))
    }

    @Test
    fun createSendsTheTripId() {
        assertEquals(ConvexCall("tripShares:createShare", mapOf("tripId" to "t1")), TripShare.create("t1"))
    }

    @Test
    fun inviteConfirmsOnlyBeforeMakingANewPublicLink() {
        assertTrue(TripShare.confirmsInvite(existing = null))
        assertFalse(TripShare.confirmsInvite(existing = "abc123"))
    }

    @Test
    fun coverMatchesTheCityIgnoringCaseAndSpacing() {
        val cities = listOf(LibraryCity("Lisbon", 2.0), LibraryCity("New York", 3.0))
        assertEquals("New York", CityCover.of(cities, "  new   york ")?.city)
        assertNull(CityCover.of(cities, "Paris"))
    }
}
