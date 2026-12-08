package app.shelvr.kit.saving

import java.io.File

class InboxBudget(private val directory: File, private val limit: Long) {
    private val staging = mutableSetOf<File>()
    private var stored = 0L
    private var reserved = 0L

    inner class Lease internal constructor(private val stage: File) {
        private var bytes = 0L
        private var holders = 1
        private var kept = 0L

        fun reserve(count: Long): Boolean = synchronized(this@InboxBudget) {
            if (holders == 0 || stored + reserved + count > limit) {
                false
            } else {
                bytes += count
                reserved += count
                true
            }
        }

        fun hold(): Boolean = synchronized(this@InboxBudget) {
            if (holders > 0) holders += 1
            holders > 0
        }

        fun release() = synchronized(this@InboxBudget) {
            if (holders == 0) return@synchronized
            holders -= 1
            if (holders > 0) return@synchronized
            reserved -= bytes
            stored += kept
            staging.remove(stage)
        }

        fun close(kept: Long) = synchronized(this@InboxBudget) {
            this.kept = kept
            release()
        }
    }

    fun open(stage: File): Lease = synchronized(this) {
        stored = directory.walk().onEnter { it !in staging }.filter { it.isFile }.sumOf { it.length() }
        staging.add(stage)
        Lease(stage)
    }
}
