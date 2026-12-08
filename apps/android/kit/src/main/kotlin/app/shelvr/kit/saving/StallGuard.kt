package app.shelvr.kit.saving

import java.io.Closeable
import java.io.IOException
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withTimeoutOrNull

object StallGuard {
    class Stalled : IOException("stalled")

    class Call internal constructor(
        private val last: AtomicLong,
        private val opened: AtomicReference<Closeable?>,
        private val now: () -> Long,
        val active: () -> Boolean,
    ) {
        fun progressed() = last.set(now())

        fun opened(resource: Closeable) = opened.set(resource)
    }

    suspend fun <T> run(
        scope: CoroutineScope,
        stallMs: Long,
        now: () -> Long = { System.nanoTime() / 1_000_000 },
        block: (Call) -> T,
    ): T {
        val last = AtomicLong(now())
        val opened = AtomicReference<Closeable?>(null)
        val job = scope.async { block(Call(last, opened, now) { isActive }) }
        while (withTimeoutOrNull(minOf(500L, stallMs)) { job.join() } == null) {
            if (now() - last.get() > stallMs) {
                job.cancel()
                runCatching { opened.get()?.close() }
                throw Stalled()
            }
        }
        return job.await()
    }
}
