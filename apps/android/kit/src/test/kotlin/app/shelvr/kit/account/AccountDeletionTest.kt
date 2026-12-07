package app.shelvr.kit.account

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

class AccountDeletionTest {
    @Test
    fun repeatedDeletionAndSignOutWaitForOneAcceptedDeletion() = runTest {
        val deletion = AccountDeletion()
        val finish = CompletableDeferred<Unit>()
        val events = mutableListOf<String>()
        val first = async {
            deletion.perform(allowed = true, request = {
                events += "request"
                finish.await()
            }, afterAcceptance = { events += "cleared" })
        }
        runCurrent()
        val duplicate = async {
            deletion.perform(allowed = false, request = { events += "duplicate" }, afterAcceptance = { events += "duplicate cleanup" })
        }
        val signOut = launch {
            deletion.wait()
            events += "sign out"
        }
        runCurrent()
        assertTrue(deletion.isRunning)
        assertEquals(listOf("request"), events)
        finish.complete(Unit)
        first.await()
        duplicate.await()
        signOut.join()
        assertEquals(listOf("request", "cleared", "sign out"), events)
        assertFalse(deletion.isRunning)
    }

    @Test
    fun aFailedRequestSkipsTheCleanupUntilAnAcceptedRetry() = runTest {
        val deletion = AccountDeletion()
        var cleared = 0
        try {
            deletion.perform(allowed = true, request = { throw IllegalStateException("refused") }, afterAcceptance = { cleared += 1 })
            fail("Deletion unexpectedly succeeded")
        } catch (_: IllegalStateException) {
        }
        assertEquals(0, cleared)
        assertFalse(deletion.isRunning)
        deletion.wait()
        deletion.perform(allowed = false, request = { fail("A refused deletion must not send") }, afterAcceptance = { cleared += 1 })
        assertEquals(0, cleared)
        deletion.perform(allowed = true, request = {}, afterAcceptance = { cleared += 1 })
        assertEquals(1, cleared)
    }
}
