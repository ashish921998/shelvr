package app.shelvr.kit.account

import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

class StoredChoice<T>(initial: T, private val save: suspend (T) -> Unit) {
    private val current = MutableStateFlow(initial)
    private val writes = Mutex()

    val value: StateFlow<T> = current.asStateFlow()

    suspend fun set(choice: T) {
        current.value = choice
        withContext(NonCancellable) { writes.withLock { save(current.value) } }
    }
}
