package app.shelvr.kit.account

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

class AccountDeletion {
    private val lock = Any()
    private var running: CompletableDeferred<Unit>? = null

    val isRunning: Boolean get() = synchronized(lock) { running != null }

    suspend fun perform(allowed: Boolean, request: suspend () -> Unit, afterAcceptance: suspend () -> Unit) {
        val (task, owner) = synchronized(lock) {
            running?.let { it to false } ?: if (allowed) CompletableDeferred<Unit>().also { running = it } to true else return
        }
        if (!owner) return task.await()
        try {
            request()
            withContext(NonCancellable) { afterAcceptance() }
            task.complete(Unit)
        } catch (error: Throwable) {
            task.completeExceptionally(error)
            throw error
        } finally {
            synchronized(lock) { if (running === task) running = null }
        }
    }

    suspend fun wait() {
        val task = synchronized(lock) { running } ?: return
        try {
            task.await()
        } catch (cancelled: CancellationException) {
            currentCoroutineContext().ensureActive()
        } catch (_: Exception) {
        }
    }
}
