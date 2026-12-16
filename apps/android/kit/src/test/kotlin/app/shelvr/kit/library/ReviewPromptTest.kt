package app.shelvr.kit.library

import app.shelvr.kit.links.AppLink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReviewPromptTest {
    private fun save(id: String, status: String, fixtureKey: String? = null) =
        LibrarySave(id = id, creationTime = 0.0, status = status, fixtureKey = fixtureKey)

    @Test
    fun waitsForThreeReadySavesThatAreNotFixtures() {
        assertNull(ReviewPrompt.readyCount(listOf(save("a", "ready"), save("b", "ready"))))
        assertNull(ReviewPrompt.readyCount(listOf(save("a", "ready"), save("b", "ready"), save("c", "ready", "dev"))))
        assertNull(ReviewPrompt.readyCount(listOf(save("a", "ready"), save("b", "ready"), save("c", "failed"))))
        assertEquals(3, ReviewPrompt.readyCount(listOf(save("a", "ready"), save("b", "ready"), save("c", "ready"), save("d", "failed"))))
    }

    @Test
    fun waitsWhileAnySaveIsStillBeingRead() {
        assertNull(ReviewPrompt.readyCount(listOf(save("a", "ready"), save("b", "ready"), save("c", "ready"), save("d", "processing"))))
    }

    @Test
    fun countsOnlyAReturnFromAnOpenedSaveToATabRoot() {
        val item = AppLink(listOf("item", "a"))
        val city = AppLink(listOf("city", "Austin"))
        assertTrue(ReviewPrompt.returnedFromSave(listOf(item), emptyList()))
        assertTrue(ReviewPrompt.returnedFromSave(listOf(city, item), emptyList()))
        assertFalse(ReviewPrompt.returnedFromSave(listOf(city, item), listOf(city)))
        assertFalse(ReviewPrompt.returnedFromSave(listOf(city), emptyList()))
        assertFalse(ReviewPrompt.returnedFromSave(emptyList(), listOf(item)))
        assertFalse(ReviewPrompt.returnedFromSave(emptyList(), emptyList()))
    }
}
