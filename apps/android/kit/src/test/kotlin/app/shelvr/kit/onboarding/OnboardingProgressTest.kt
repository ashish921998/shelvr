package app.shelvr.kit.onboarding

import app.shelvr.kit.onboarding.OnboardingProgress.Step
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OnboardingProgressTest {
    @Test
    fun backFromSkippedShareResumesThePracticeStep() {
        val progress = OnboardingProgress(step = Step.AHA_SHARE).advance(skipping = true)
        assertEquals(Step.AHA_SPOTS, progress.step)
        val restored = requireNotNull(OnboardingProgress.decode(progress.encode()))
        assertEquals(progress.demoOperationId, restored.demoOperationId)
        val back = restored.back()
        assertEquals(Step.AHA_SHARE, back.step)
        val again = back.advance()
        assertFalse(again.skippedShare)
        assertEquals(Step.FIRST_SAVE, again.step)
    }

    @Test
    fun skippingReplacesAFormerAnswer() {
        val goal = OnboardingProgress(step = Step.GOAL).advance(skipping = true)
        assertEquals(setOf("date", "travel", "food"), goal.goals)
        val been = goal.copy(visitedCities = setOf("lisbon")).advance(skipping = true)
        assertTrue(been.visitedCities.isEmpty())
        assertEquals(Step.CHART, been.step)
        val city = OnboardingProgress(step = Step.CITY, city = "lisbon").advance(skipping = true)
        assertNull(city.city)
    }

    @Test
    fun stepsKeepTheirPositionsAndIdsForAnalytics() {
        assertEquals(
            listOf(
                "opener", "saved_count", "goal", "been_cities", "progress_chart", "city", "city_echo", "aha_share",
                "first_save", "aha_spots", "carousel", "notification_ask",
            ),
            Step.entries.map { it.id },
        )
        assertEquals(mapOf("step_id" to "city_echo", "step_index" to 6, "flow_version" to 27), OnboardingProgress().stepProperties(Step.CITY_ECHO))
        val last = OnboardingProgress(step = Step.NOTIFICATIONS)
        assertEquals(last, last.advance())
        assertEquals(OnboardingProgress(demoOperationId = "x"), OnboardingProgress(demoOperationId = "x").back())
    }

    @Test
    fun progressStoredBySwiftDecodes() {
        val stored = """{"step":"ahaSpots","goals":["date"],"visitedCities":["paris"],"city":"lisbon","skippedShare":true,
            "demoOperationID":"link:ABC","viewed":["opener","goal"],"awaitingAccountAccess":true}"""
        val progress = requireNotNull(OnboardingProgress.decode(stored))
        assertEquals(Step.AHA_SPOTS, progress.step)
        assertEquals(setOf(Step.OPENER, Step.GOAL), progress.viewed)
        assertEquals("link:ABC", progress.demoOperationId)
        assertEquals(true, progress.awaitingAccountAccess)
        assertNull(OnboardingProgress.decode("not json"))
        assertNotEquals(OnboardingProgress().demoOperationId, OnboardingProgress().demoOperationId)
    }

    @Test
    fun completedPropertiesMatchTheExpoEvent() {
        val properties = OnboardingProgress(
            goals = setOf("food", "travel"),
            savedCount = "TenToFifty",
            city = "lisbon",
            visitedCities = setOf("paris", "rome"),
        ).completedProperties
        assertEquals(listOf("travel", "food"), properties["goals"])
        assertEquals("travel", properties["goal"])
        assertEquals("tenToFifty", properties["saved_count"])
        assertEquals(listOf("Travel", "Restaurants to try"), properties["space_names"])
        assertEquals(listOf("Travel"), properties["interests"])
        assertEquals(emptyList<String>(), properties["travel_vibes"])
        assertEquals(2, properties["been_count"])
        assertEquals("lisbon", properties["sample_city"])
        assertEquals(27, OnboardingProgress.FLOW_VERSION)
        val empty = OnboardingProgress().completedProperties
        assertFalse("sample_city" in empty || "goal" in empty || "saved_count" in empty)
    }

    @Test
    fun sampleReelsParseTheBundledShape() {
        val reels = SampleReel.parse(
            """[{"id":"new-york","url":"https://www.instagram.com/reel/abc/","creator":"@nyc","places":[{"name":"Katz's","lat":40.7,"lng":-73.9}]}]""",
        )
        assertEquals("new-york", reels.single().id)
        assertEquals("https://www.instagram.com/reel/abc/embed/", reels.single().embedUrl)
        assertEquals("Katz's", reels.single().places.single().name)
        assertTrue(SampleReel.parse("[").isEmpty())
    }
}
