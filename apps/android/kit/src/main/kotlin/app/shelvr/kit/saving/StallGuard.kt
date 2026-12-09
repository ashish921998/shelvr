package app.shelvr.kit.saving

import java.io.Closeable
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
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
    private val maxCallsPerKey: Int,
    private val maxCalls: Int,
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

    private val calls = AtomicInteger(0)
    private val callsByKey = ConcurrentHashMap<String, AtomicInteger>()

    fun deadline(afterMs: Long): Long = now() + afterMs

    suspend fun <T> run(deadline: Long = Long.MAX_VALUE, key: String = "", block: (Call) -> T): T {
        if (now() >= deadline) throw Stalled()
        val keyed = callsByKey.computeIfAbsent(key) { AtomicInteger(0) }
        val finished = {
            calls.decrementAndGet()
            keyed.decrementAndGet()
        }
        val overKey = keyed.incrementAndGet() > maxCallsPerKey
        val overAll = calls.incrementAndGet() > maxCalls
        if (overKey || overAll) {
            finished()
            throw Busy()
        }
        val last = AtomicLong(now())
        val resources = ConcurrentLinkedQueue<Closeable>()
        val job = scope.async { block(Call(last, resources, now) { isActive }) }
        job.invokeOnCompletion { finished() }
        while (withTimeoutOrNull(minOf(500L, stallMs)) { job.join() } == null) {
            if (now() - last.get() > stallMs || now() >= deadline) {
                calls.incrementAndGet()
                keyed.incrementAndGet()
                job.cancel()
                val cleanup = scope.launch { resources.forEach { runCatching { it.close() } } }
                cleanup.invokeOnCompletion { finished() }
                throw Stalled()
            }
        }
        return job.await()
    }
}
