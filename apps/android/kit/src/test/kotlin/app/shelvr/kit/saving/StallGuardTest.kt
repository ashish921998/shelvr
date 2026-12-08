package app.shelvr.kit.saving

import java.io.Closeable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StallGuardTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Test fun aCallThatStopsProgressingIsAbandonedAndItsResourcesClosed() = runBlocking {
        val guard = StallGuard(scope, stallMs = 200, maxCallsPerKey = 2, maxCalls = 8)
        val never = CountDownLatch(1)
        val closed = CountDownLatch(2)
        val stillActive = AtomicBoolean(true)
        assertThrows<StallGuard.Stalled> {
            runBlocking {
                guard.run { call ->
                    call.onAbandon(Closeable { closed.countDown() })
                    call.onAbandon(Closeable { closed.countDown() })
                    never.await(5, TimeUnit.SECONDS)
                    stillActive.set(call.active())
                }
            }
        }
        assertTrue(closed.await(1, TimeUnit.SECONDS))
        never.countDown()
        Thread.sleep(100)
        assertFalse(stillActive.get())
    }

    @Test fun abandonedCallsStillBlockedRefuseNewWorkUntilTheyReturn() = runBlocking {
        val guard = StallGuard(scope, stallMs = 200, maxCallsPerKey = 1, maxCalls = 8)
        val release = CountDownLatch(1)
        val returned = CountDownLatch(1)
        assertThrows<StallGuard.Stalled> {
            runBlocking {
                guard.run {
                    release.await(5, TimeUnit.SECONDS)
                    returned.countDown()
                }
            }
        }
        assertThrows<StallGuard.Busy> { runBlocking { guard.run { "refused" } } }
        release.countDown()
        assertTrue(returned.await(1, TimeUnit.SECONDS))
        Thread.sleep(100)
        assertEquals("accepted", guard.run { "accepted" })
    }

    @Test fun aProviderAtItsCapIsRefusedWhileAnotherProviderStillRuns() = runBlocking {
        val guard = StallGuard(scope, stallMs = 200, maxCallsPerKey = 1, maxCalls = 8)
        val release = CountDownLatch(1)
        assertThrows<StallGuard.Stalled> {
            runBlocking { guard.run(key = "hostile") { release.await(5, TimeUnit.SECONDS) } }
        }
        assertThrows<StallGuard.Busy> { runBlocking { guard.run(key = "hostile") { "refused" } } }
        assertEquals("accepted", guard.run(key = "photos") { "accepted" })
        release.countDown()
    }

    @Test fun callsStillBlockedAcrossProvidersAreCappedInTotal() = runBlocking {
        val guard = StallGuard(scope, stallMs = 200, maxCallsPerKey = 4, maxCalls = 2)
        val release = CountDownLatch(1)
        assertThrows<StallGuard.Stalled> {
            runBlocking { guard.run(key = "first") { release.await(5, TimeUnit.SECONDS) } }
        }
        assertThrows<StallGuard.Busy> { runBlocking { guard.run(key = "second") { "refused" } } }
        release.countDown()
        Thread.sleep(200)
        assertEquals("accepted", guard.run(key = "second") { "accepted" })
    }

    @Test fun aSlowCallThatKeepsProgressingFinishes() = runBlocking {
        val result = StallGuard(scope, stallMs = 300, maxCallsPerKey = 1, maxCalls = 8).run { call ->
            repeat(6) {
                Thread.sleep(100)
                call.progressed()
            }
            "done"
        }
        assertEquals("done", result)
    }

    @Test fun aCallStillProgressingPastItsDeadlineIsAbandoned() = runBlocking {
        val guard = StallGuard(scope, stallMs = 5_000, maxCallsPerKey = 2, maxCalls = 8)
        val deadline = guard.deadline(1_000)
        val stillActive = AtomicBoolean(true)
        assertThrows<StallGuard.Stalled> {
            runBlocking {
                guard.run(deadline) { call ->
                    while (call.active()) {
                        Thread.sleep(50)
                        call.progressed()
                    }
                    stillActive.set(false)
                }
            }
        }
        Thread.sleep(200)
        assertFalse(stillActive.get())
        assertThrows<StallGuard.Stalled> { runBlocking { guard.run(deadline) { "too late" } } }
        Unit
    }

    @Test fun aCleanupThatBlocksDoesNotHoldTheCaller() = runBlocking {
        val guard = StallGuard(scope, stallMs = 200, maxCallsPerKey = 2, maxCalls = 8)
        val stuck = CountDownLatch(1)
        val started = System.nanoTime()
        assertThrows<StallGuard.Stalled> {
            runBlocking {
                guard.run { call ->
                    call.onAbandon(Closeable { stuck.await(5, TimeUnit.SECONDS) })
                    stuck.await(5, TimeUnit.SECONDS)
                }
            }
        }
        assertTrue((System.nanoTime() - started) / 1_000_000 < 2_000)
        stuck.countDown()
    }

    @Test fun aFailureInsideTheCallReachesTheCaller() = runBlocking {
        assertThrows<IllegalStateException> {
            runBlocking { StallGuard(scope, stallMs = 1_000, maxCallsPerKey = 1, maxCalls = 8).run<String> { throw IllegalStateException("unreadable") } }
        }
        Unit
    }
}
