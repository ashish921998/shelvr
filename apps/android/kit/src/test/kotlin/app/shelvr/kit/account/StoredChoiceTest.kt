package app.shelvr.kit.account

import org.junit.Assert.assertEquals
import org.junit.Test
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

class StoredChoiceTest {
    @Test
    fun theLastChoiceIsTheOneSavedWhenAnEarlierSaveIsSlow() = runTest {
        val saved = mutableListOf<Appearance>()
        val slow = CompletableDeferred<Unit>()
        val choice = StoredChoice(Appearance.SYSTEM) { appearance ->
            if (saved.isEmpty()) slow.await()
            saved += appearance
        }
        launch { choice.set(Appearance.LIGHT) }
        runCurrent()
        launch { choice.set(Appearance.WARM_DARK) }
        runCurrent()
        slow.complete(Unit)
        runCurrent()
        assertEquals(Appearance.WARM_DARK, choice.value.value)
        assertEquals(Appearance.WARM_DARK, saved.last())
    }

    @Test
    fun aCancelledSelectionStillSaves() = runTest {
        val saved = mutableListOf<Appearance>()
        val slow = CompletableDeferred<Unit>()
        val choice = StoredChoice(Appearance.SYSTEM) { appearance ->
            slow.await()
            saved += appearance
        }
        val job = launch { choice.set(Appearance.LIGHT) }
        runCurrent()
        job.cancel()
        slow.complete(Unit)
        runCurrent()
        assertEquals(listOf(Appearance.LIGHT), saved)
    }
}
