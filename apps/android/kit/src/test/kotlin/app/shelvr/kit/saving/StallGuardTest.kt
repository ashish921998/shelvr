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

    @Test fun aCallThatStopsProgressingIsAbandonedAndItsStreamClosed() = runBlocking {
        val never = CountDownLatch(1)
        val closed = CountDownLatch(1)
        val stillActive = AtomicBoolean(true)
        assertThrows<StallGuard.Stalled> {
            runBlocking {
                StallGuard.run(scope, stallMs = 200) { call ->
                    call.opened(Closeable { closed.countDown() })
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

    @Test fun aSlowCallThatKeepsProgressingFinishes() = runBlocking {
        val result = StallGuard.run(scope, stallMs = 300) { call ->
            repeat(6) {
                Thread.sleep(100)
                call.progressed()
            }
            "done"
        }
        assertEquals("done", result)
    }

    @Test fun aFailureInsideTheCallReachesTheCaller() = runBlocking {
        assertThrows<IllegalStateException> {
            runBlocking { StallGuard.run<String>(scope, stallMs = 1_000) { throw IllegalStateException("unreadable") } }
        }
        Unit
    }
}
