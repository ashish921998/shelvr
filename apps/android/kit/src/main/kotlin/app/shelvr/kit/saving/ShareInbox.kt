package app.shelvr.kit.saving

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

sealed class ShareInboxException(message: String) : Exception(message) {
    class OwnerChanged : ShareInboxException("owner_changed")
    class NothingToSave : ShareInboxException("nothing_to_save")
    class LongNoteNeedsRecovery : ShareInboxException("long_note_needs_recovery")
    class CorruptManifest : ShareInboxException("corrupt_manifest")
    class AlreadyQueued : ShareInboxException("already_queued")
}

class PendingShare internal constructor(
    private val manifest: File,
    private val inbox: ShareInbox,
    private val owner: String,
) {
    val delivery: Result<InboxPayload> = runCatching {
        val payload = ShareInbox.read(manifest)
        if (payload.kind == InboxPayload.Kind.IMAGE) payload.copy(value = File(manifest.parentFile, payload.value).path) else payload
    }

    fun discard() = removeManifest()

    fun copyAndRemoveNote(owner: String, copy: (String) -> Boolean): Boolean {
        if (owner != this.owner) throw ShareInboxException.OwnerChanged()
        inbox.checkOwner(owner, manifest.parentFile)
        val current = ShareInbox.read(manifest)
        val expected = delivery.getOrNull() ?: return false
        if (current.operationId != expected.operationId || current.kind != InboxPayload.Kind.NOTE) return false
        if (!copy(current.value)) return false
        removeManifest()
        return true
    }

    internal fun removeManifest() {
        inbox.checkOwner(owner, manifest.parentFile)
        if (!manifest.delete() && manifest.exists()) throw IOException("could not remove share")
        delivery.getOrNull()?.takeIf { it.kind == InboxPayload.Kind.IMAGE }?.let { File(it.value).delete() }
    }
}

class ShareInbox(val directory: File, private val now: () -> Long = System::currentTimeMillis) {
    class FailedShare(val share: PendingShare, val error: Throwable, val listed: Set<String>)

    val activeOwner: String? get() = runCatching { ownerOf(directory) }.getOrNull()

    fun activate(owner: String?) = withLock {
        val previous = currentOwner()
        val marker = File(directory, OWNER)
        if (previous != owner) removeIfPresent(File(directory, CAPTURE_SESSION))
        val pending = batches().filter { runCatching { ownerOf(it) }.getOrNull() == UNSIGNED_OWNER }
        if (owner != null) {
            if (previous != null && previous != owner) pending.forEach(::removeIfPresent)
            if (previous != owner) writeAtomically(marker, owner)
            if (previous == null || previous == owner) pending.forEach { writeAtomically(File(it, OWNER), owner) }
        } else {
            pruneBatches(if (previous == null) UNSIGNED_OWNER else null)
            removeIfPresent(marker)
        }
    }

    fun prune(keeping: String?) = withLock {
        if (currentOwner() != keeping) throw ShareInboxException.OwnerChanged()
        pruneBatches(keeping ?: UNSIGNED_OWNER)
    }

    fun stage(owner: String?, id: UUID = UUID.randomUUID()): File = withLock {
        if (currentOwner() != owner) throw ShareInboxException.OwnerChanged()
        if (File(directory, "$id$READY").exists()) throw ShareInboxException.AlreadyQueued()
        val folder = File(directory, "$id$STAGING")
        folder.deleteRecursively()
        val session = captureSession()
        if (!folder.mkdir()) throw IOException("could not stage share")
        try {
            File(folder, OWNER).writeText(owner ?: UNSIGNED_OWNER)
            File(folder, CAPTURE_SESSION).writeText(session)
        } catch (error: IOException) {
            folder.deleteRecursively()
            throw error
        }
        folder
    }

    fun newImage(stage: File): Pair<File, InboxPayload> {
        val name = UUID.randomUUID().toString()
        return File(stage, name) to InboxPayload(InboxPayload.Kind.IMAGE, name)
    }

    fun publish(payloads: List<InboxPayload>, stage: File) {
        if (payloads.isEmpty()) throw ShareInboxException.NothingToSave()
        val owner = ownerOf(stage)
        payloads.forEachIndexed { index, payload -> write(payload, File(stage, "$index$MANIFEST")) }
        withLock {
            val active = currentOwner() ?: UNSIGNED_OWNER
            val staged = File(stage, CAPTURE_SESSION).readText()
            if (active != owner || staged != captureSession()) throw ShareInboxException.OwnerChanged()
            val ready = File(directory, stage.name.removeSuffix(STAGING) + READY)
            if (!stage.renameTo(ready)) throw IOException("could not publish share")
        }
    }

    fun queue(payloads: List<InboxPayload>, owner: String?, attach: (File) -> List<InboxPayload> = { emptyList() }) {
        val stage = stage(owner)
        try {
            publish(payloads + attach(stage), stage)
        } catch (error: Exception) {
            stage.deleteRecursively()
            throw error
        }
    }

    suspend fun drain(
        owner: String,
        send: suspend (InboxPayload) -> Unit,
        batchFinished: () -> Unit = {},
        listed: (Set<String>) -> Unit = {},
    ): FailedShare? {
        if (activeOwner != owner) throw ShareInboxException.OwnerChanged()
        var firstFailure: FailedShare? = null
        val batches = owned(owner)
        val names = batches.mapTo(mutableSetOf()) { it.name }
        listed(names)
        for (batch in batches) {
            for (file in manifests(batch)) {
                checkOwner(owner, batch)
                val share = PendingShare(file, this, owner)
                try {
                    send(share.delivery.getOrThrow())
                    share.removeManifest()
                } catch (error: ShareInboxException.OwnerChanged) {
                    throw error
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    checkOwner(owner, batch)
                    if (firstFailure == null) firstFailure = FailedShare(share, error, names)
                }
            }
            if (manifests(batch).isEmpty()) removeIfPresent(batch)
            batchFinished()
        }
        return firstFailure
    }

    fun batchNames(owner: String): Set<String> = owned(owner).mapTo(mutableSetOf()) { it.name }

    fun hasUnlisted(owner: String, listed: Set<String>): Boolean = owned(owner).any { it.name !in listed }

    private fun owned(owner: String): List<File> = batches().filter { runCatching { ownerOf(it) }.getOrNull() == owner }

    internal fun checkOwner(owner: String, batch: File) {
        if (activeOwner != owner || runCatching { ownerOf(batch) }.getOrNull() != owner) {
            throw ShareInboxException.OwnerChanged()
        }
    }

    internal fun batches(): List<File> =
        directory.listFiles { file -> file.name.endsWith(READY) }.orEmpty().sortedBy { it.lastModified() }

    internal fun manifests(batch: File): List<File> =
        batch.listFiles { file -> file.name.endsWith(MANIFEST) }.orEmpty()
            .sortedBy { it.name.removeSuffix(MANIFEST).toIntOrNull() ?: Int.MAX_VALUE }

    private fun pruneBatches(keeping: String?) {
        for (entry in directory.listFiles().orEmpty()) {
            when {
                entry.name.endsWith(READY) ->
                    if (keeping == null || runCatching { ownerOf(entry) }.getOrNull() != keeping) removeIfPresent(entry)
                entry.name.endsWith(STAGING) ->
                    if (now() - entry.lastModified() > STAGING_LIFETIME_MS) removeIfPresent(entry)
            }
        }
    }

    private fun ownerOf(folder: File): String {
        val value = File(folder, OWNER).readText()
        if (value.isEmpty()) throw ShareInboxException.OwnerChanged()
        return value
    }

    private fun currentOwner(): String? {
        val marker = File(directory, OWNER)
        if (!marker.exists()) return null
        return ownerOf(directory)
    }

    private fun captureSession(): String {
        val marker = File(directory, CAPTURE_SESSION)
        if (marker.isFile) return marker.readText()
        val session = UUID.randomUUID().toString()
        writeAtomically(marker, session)
        return session
    }

    private fun <T> withLock(operation: () -> T): T {
        if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) throw IOException("no share inbox")
        val lock = LOCKS.computeIfAbsent(directory.canonicalPath) { Any() }
        return synchronized(lock) { operation() }
    }

    private fun writeAtomically(file: File, text: String) {
        val temporary = File(file.parentFile, "${file.name}.${UUID.randomUUID()}.tmp")
        temporary.writeText(text)
        try {
            Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (error: AtomicMoveNotSupportedException) {
            Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
        } finally {
            temporary.delete()
        }
    }

    private fun removeIfPresent(file: File) {
        if (file.exists() && !file.deleteRecursively() && file.exists()) throw IOException("could not remove ${file.name}")
    }

    companion object {
        private const val OWNER = "owner"
        private const val CAPTURE_SESSION = "capture-session"
        private const val UNSIGNED_OWNER = "awaiting-sign-in"
        private const val STAGING = ".staging"
        private const val READY = ".ready"
        private const val MANIFEST = ".json"
        private const val STAGING_LIFETIME_MS = 24L * 60 * 60 * 1000
        private val LOCKS = ConcurrentHashMap<String, Any>()

        private val json = Json { ignoreUnknownKeys = true }

        private fun isUuid(value: String): Boolean = runCatching { UUID.fromString(value).toString() == value }.getOrDefault(false)

        internal fun write(payload: InboxPayload, file: File) {
            file.writeText(json.encodeToString(InboxPayload.serializer(), payload))
        }

        internal fun read(file: File): InboxPayload {
            val payload = try {
                json.decodeFromString(InboxPayload.serializer(), file.readText())
            } catch (error: SerializationException) {
                throw ShareInboxException.CorruptManifest()
            } catch (error: IllegalArgumentException) {
                throw ShareInboxException.CorruptManifest()
            }
            if (payload.operationId.isBlank()) throw ShareInboxException.CorruptManifest()
            if (payload.kind == InboxPayload.Kind.IMAGE && !isUuid(payload.value)) throw ShareInboxException.CorruptManifest()
            return payload
        }
    }
}
