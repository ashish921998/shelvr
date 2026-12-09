package app.shelvr.kit.saving

import app.shelvr.kit.pro.PhotoUploadFailure
import app.shelvr.kit.pro.SaveFailure
import java.io.File
import kotlinx.coroutines.CancellationException

interface ShareSaver {
    val userId: String?

    suspend fun saveLink(url: String, operationId: String, source: SaveSource, checkpoint: () -> Unit): String
    suspend fun saveNote(text: String, operationId: String, source: SaveSource, checkpoint: () -> Unit)
    suspend fun saveImage(file: File, operationId: String, source: SaveSource, checkpoint: () -> Unit): String
}

class ShareInboxProcessor(private val inbox: ShareInbox, private val saver: ShareSaver) {
    data class Attempt(val operationId: String, val kind: String, val source: SaveSource) {
        internal constructor(payload: InboxPayload) : this(payload.operationId, payload.kind.wire, SaveSource.SHARE_EXTENSION)
    }

    sealed interface Event {
        data class Started(val attempt: Attempt) : Event
        data class Failed(val attempt: Attempt, val stage: String, val imageReason: String = SaveFailure.OTHER.imageReason) : Event
        data class Saved(val count: Int) : Event
    }

    data class Failure(
        val share: PendingShare? = null,
        val copyKey: String = "share.retryHelp",
        val canRecoverNote: Boolean = false,
        val requiresPro: Boolean = false,
        val listed: Set<String> = emptySet(),
    )

    fun updateOwner() = inbox.activate(saver.userId)

    suspend fun drain(owner: String, listed: (Set<String>) -> Unit = {}, observe: (Event) -> Unit = {}): Failure? {
        val checkpoint = { if (saver.userId != owner) throw ShareInboxException.OwnerChanged() }
        checkpoint()
        updateOwner()
        inbox.prune(owner)
        var saved = 0
        var failed = false
        val refusal = inbox.drain(owner, send = { payload ->
            checkpoint()
            val attempt = Attempt(payload)
            observe(Event.Started(attempt))
            try {
                send(payload, checkpoint)
                checkpoint()
                saved += 1
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                checkpoint()
                observe(failedEvent(attempt, payload.kind, error))
                failed = true
                throw error
            }
        }, batchFinished = {
            if (!failed && saved > 0) observe(Event.Saved(saved))
            saved = 0
            failed = false
        }, listed = listed) ?: return null
        if (refusal.error is ShareInboxException.LongNoteNeedsRecovery) {
            return Failure(refusal.share, "share.longNoteRecovery", canRecoverNote = true, listed = refusal.listed)
        }
        if (refusal.share.delivery.getOrNull()?.kind == InboxPayload.Kind.IMAGE) {
            val failure = imageFailure(refusal.error)
            return Failure(
                share = refusal.share,
                copyKey = if (failure == SaveFailure.OTHER) "share.retryHelp" else failure.photoMessage,
                requiresPro = failure == SaveFailure.PRO_REQUIRED,
                listed = refusal.listed,
            )
        }
        val requiresPro = SaveRefused.stage(refusal.error) == SaveRefused.PRO_REQUIRED
        return Failure(
            share = refusal.share,
            copyKey = if (requiresPro) "freePlan.leftBody" else "share.retryHelp",
            requiresPro = requiresPro,
            listed = refusal.listed,
        )
    }

    private fun failedEvent(attempt: Attempt, kind: InboxPayload.Kind, error: Throwable): Event.Failed {
        if (kind != InboxPayload.Kind.IMAGE) return Event.Failed(attempt, SaveRefused.stage(error))
        val failure = imageFailure(error)
        return Event.Failed(attempt, failure.stage, failure.imageReason)
    }

    private suspend fun send(payload: InboxPayload, checkpoint: () -> Unit) {
        when (payload.kind) {
            InboxPayload.Kind.LINK -> saver.saveLink(payload.value, payload.operationId, SaveSource.SHARE_EXTENSION, checkpoint)
            InboxPayload.Kind.NOTE -> {
                if (!fitsLibrary(payload.value)) throw ShareInboxException.LongNoteNeedsRecovery()
                saver.saveNote(payload.value, payload.operationId, SaveSource.SHARE_EXTENSION, checkpoint)
            }
            InboxPayload.Kind.IMAGE -> saver.saveImage(File(payload.value), payload.operationId, SaveSource.SHARE_EXTENSION, checkpoint)
        }
    }

    companion object {
        fun fitsLibrary(text: String): Boolean = text.length <= 100_000

        fun imageFailure(error: Throwable): SaveFailure = (error as? PhotoUploadFailure)?.failure
            ?: if (SaveRefused.stage(error) == SaveRefused.PRO_REQUIRED) SaveFailure.PRO_REQUIRED else SaveFailure.OTHER
    }
}
