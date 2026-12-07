package app.shelvr.kit.passport

import app.shelvr.kit.city.fixture
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BadgeTest {
    @Test
    fun badgeProgressCountsDistinctKindsAndPicksTheClosestNextGoal() {
        val stamps = List(5) { BadgeStamp("Lisbon", "PT", listOf("coffee", "coffee", "food")) }
        val rows = PassportBadge.visible(stamps, emptyList(), listOf(PassportCompletion("Lisbon", 5, 5)))
        assertEquals(listOf("firstStamp", "completionist", "coffeeCrawler"), rows.filter { it.earned }.map { it.id })
        assertEquals("explorer", rows.last().id)
        assertEquals(5, rows.last().have)
        val locked = PassportBadge.visible(stamps, emptyList(), emptyList(), locked = true)
        assertEquals(PassportBadge.all.size, locked.size)
        assertEquals(5, locked.first { it.id == "coffeeCrawler" }.have)
    }

    @Test
    fun expiredOrMissingSubscriptionExpiryDoesNotUnlockMilestones() {
        assertTrue(PassportEntitlement("lifetime").active(10_000))
        assertTrue(PassportEntitlement("trialing", 10_001.0).active(10_000))
        assertFalse(PassportEntitlement("pro", 10_000.0).active(10_000))
        assertFalse(PassportEntitlement("pro").active(10_000))
    }

    @Serializable
    private data class Vector(
        val stamps: List<BadgeStamp>,
        val cities: List<PassportCityStamp>,
        val completion: List<PassportCompletion>,
        val expected: List<Expected>,
    ) {
        @Serializable
        data class Expected(val id: String, val have: Int)
    }

    @Test
    fun visibleBadgeRowsMatchTheExpoVector() {
        val vector = fixture<Vector>("passport-badges.json")
        val visible = PassportBadge.visible(vector.stamps, vector.cities, vector.completion)
        assertEquals(vector.expected.map { it.id }, visible.map { it.id })
        assertEquals(vector.expected.map { it.have }, visible.map { it.have })
    }
}
