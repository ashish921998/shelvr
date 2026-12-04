package app.shelvr.kit.city

import kotlinx.serialization.Serializable

@Serializable
data class Entry<T>(val id: Long, val route: T)

@Serializable
data class EntryStack<T>(val entries: List<Entry<T>>, val next: Long) {
    val top: Entry<T> get() = entries.last()

    fun push(from: Long, route: T): EntryStack<T>? =
        ifTop(from) { EntryStack(entries + Entry(next, route), next + 1) }

    fun replace(from: Long, route: T): EntryStack<T>? =
        ifTop(from) { EntryStack(entries.dropLast(1) + Entry(next, route), next + 1) }

    fun pop(from: Long): EntryStack<T>? = ifTop(from) { copy(entries = entries.dropLast(1)) }

    private fun ifTop(from: Long, change: () -> EntryStack<T>): EntryStack<T>? =
        if (entries.lastOrNull()?.id == from) change() else null

    companion object {
        fun <T> start(route: T): EntryStack<T> = EntryStack(listOf(Entry(0, route)), 1)
    }
}
