package app.shelvr.kit.saving

import java.io.Closeable
import java.io.IOException
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class StallGuard(
    private val scope: CoroutineScope,
    private val stallMs: Long,
    private val maxAbandoned: Int,
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    class Stalled : IOException("stalled")

    class Busy : IOException("too many stalled calls")

    class Call internal constructor(
        private val last: AtomicLong,
        private val resources: ConcurrentLinkedQueue<Closeable>,
        private val now: () -> Long,
        val active: () -> Boolean,
    ) {
        fun progressed() = last.set(now())

        fun onAbandon(resource: Closeable) {
            resources.add(resource)
        }
    }

    private val abandoned = AtomicInteger(0)

    fun deadline(afterMs: Long): Long = now() + afterMs

    suspend fun <T> run(deadline: Long = Long.MAX_VALUE, block: (Call) -> T): T {
        if (abandoned.get() >= maxAbandoned) throw Busy()
        if (now() >= deadline) throw Stalled()
        val last = AtomicLong(now())
        val resources = ConcurrentLinkedQueue<Closeable>()
        val job = scope.async { block(Call(last, resources, now) { isActive }) }
        while (withTimeoutOrNull(minOf(500L, stallMs)) { job.join() } == null) {
            if (now() - last.get() > stallMs || now() >= deadline) {
                abandoned.incrementAndGet()
                job.cancel()
                val cleanup = scope.launch { resources.forEach { runCatching { it.close() } } }
                job.invokeOnCompletion { cleanup.invokeOnCompletion { abandoned.decrementAndGet() } }
                throw Stalled()
            }
        }
        return job.await()
    }
}
