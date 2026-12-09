package app.shelvr.save.saving

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.Backend
import app.shelvr.kit.saving.InboxPayload
import app.shelvr.kit.saving.PastedLink
import app.shelvr.kit.saving.PendingShare
import app.shelvr.kit.saving.SaveRefused
import app.shelvr.kit.saving.SaveSource
import app.shelvr.kit.saving.ShareInboxException
import app.shelvr.kit.saving.ShareInboxProcessor
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.Analytics
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class SavingViewModel(application: Application, private val saved: SavedStateHandle) : AndroidViewModel(application) {
    sealed interface PasteState {
        data object Idle : PasteState

        data object Saving : PasteState

        data class Saved(val id: String) : PasteState

        data object NotALink : PasteState

        data object ProRequired : PasteState

        data object Failed : PasteState
    }

    private val app = application as ShelvrApplication
    private val backend: Backend = app.backend
    private val inbox by lazy { ShareInboxStore.inbox(application) }
    private val saver = ConvexShareSaver(app.client, { signedInUser }, ShareInboxStore.debugFault(application))
    private val processor by lazy { ShareInboxProcessor(inbox, saver) }
    private val _failure = MutableStateFlow<ShareInboxProcessor.Failure?>(null)
    private val _savedShares = MutableSharedFlow<Int>(extraBufferCapacity = 4)
    private val _paste = MutableStateFlow<PasteState>(PasteState.Idle)
    private var pasteOpen = false
    private var heldPaste = 0L
    private var resumedPaste: String? = null
    private var pasteTickets = 0L
    private var draining: Job? = null
    private var foreground = false
    private val signedInUser: String? get() = backend.currentSession?.userId
    private var lastOwner: String? = null
    private var ownerSession = 0
    private var drainAgain = false

    val failure: StateFlow<ShareInboxProcessor.Failure?> = _failure.asStateFlow()
    val savedShares: SharedFlow<Int> = _savedShares
    val paste: StateFlow<PasteState> = _paste.asStateFlow()

    init {
        viewModelScope.launch {
            backend.state.collect { state ->
                if (state is Backend.State.SignedOut || state is Backend.State.SignedIn) {
                    val id = (state as? Backend.State.SignedIn)?.userId
                    if (id != lastOwner) {
                        lastOwner = id
                        ownerSession++
                        _failure.value = null
                    }
                    withContext(Dispatchers.IO) { runCatching { processor.updateOwner() } }
                }
                if (state is Backend.State.SignedOut) withContext(Dispatchers.IO) { runCatching { inbox.prune(null) } }
                drain()
            }
        }
        viewModelScope.launch { ShareInboxStore.published.collect { drain() } }
    }

    fun foregroundChanged(active: Boolean) {
        foreground = active
        if (active) drain()
    }

    fun retry() {
        _failure.value = null
        drain()
    }

    fun dismiss() {
        val failure = _failure.value ?: return
        _failure.value = null
        val owner = signedInUser ?: return
        viewModelScope.launch {
            val missed = withContext(Dispatchers.IO) { runCatching { inbox.hasUnlisted(owner, failure.listed) }.getOrDefault(false) }
            if (missed) drain()
        }
    }

    fun discard(share: PendingShare) {
        if (signedInUser == null) return
        val session = ownerSession
        val failure = _failure.value
        _failure.value = null
        viewModelScope.launch {
            val removed = withContext(Dispatchers.IO) { runCatching { share.discard() }.isSuccess }
            if (removed) drain() else if (ownerSession == session) _failure.value = failure
        }
    }

    fun copyNote(share: PendingShare, copy: (String) -> Boolean) {
        val owner = signedInUser ?: return
        viewModelScope.launch {
            val copied = withContext(Dispatchers.IO) { runCatching { share.copyAndRemoveNote(owner, copy) }.getOrDefault(false) }
            if (copied) {
                _failure.value = null
                drain()
            }
        }
    }

    private fun drain() {
        if (!foreground || signedInUser == null || _failure.value != null) return
        if (draining?.isActive == true) {
            drainAgain = true
            return
        }
        draining = viewModelScope.launch {
            do {
                drainAgain = false
                val owner = signedInUser ?: break
                val result = drainOnce(owner)
                if (signedInUser == owner) _failure.value = result
            } while (drainAgain && foreground && _failure.value == null)
        }
    }

    private fun observe(event: ShareInboxProcessor.Event) {
        when (event) {
            is ShareInboxProcessor.Event.Saved -> _savedShares.tryEmit(event.count)
            is ShareInboxProcessor.Event.Failed -> if (event.attempt.kind == InboxPayload.Kind.IMAGE.wire) {
                Analytics.capture("images_save_failed", mapOf("reason" to event.imageReason, "image_count" to 1))
            }
            is ShareInboxProcessor.Event.Started -> Unit
        }
    }

    private suspend fun drainOnce(owner: String): ShareInboxProcessor.Failure? {
        var listing = emptySet<String>()
        return try {
            withContext(Dispatchers.IO) {
                listing = runCatching { inbox.batchNames(owner) }.getOrDefault(emptySet())
                processor.drain(owner, listed = { listing = it }, observe = ::observe)
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: ShareInboxException.OwnerChanged) {
            null
        } catch (_: Exception) {
            if (signedInUser == owner) ShareInboxProcessor.Failure(listed = listing) else null
        }
    }

    fun savePastedLink(input: String) {
        if (_paste.value == PasteState.Saving) return
        val session = backend.currentSession ?: return
        val live = { backend.currentSession == session }
        val prior = saved.get<String>(PENDING_URL)?.let { url -> saved.get<String>(PENDING_OPERATION)?.let { PastedLink(url, it) } }
        val link = PastedLink.parse(input, retrying = prior)
        if (link == null) {
            _paste.value = PasteState.NotALink
            return
        }
        saved[PENDING_URL] = link.url
        saved[PENDING_OPERATION] = link.operationId
        _paste.value = PasteState.Saving
        val properties = mapOf("save_source" to "manual_link", "save_kind" to "link", "operation_id" to link.operationId)
        Analytics.capture("save_attempt_started", properties)
        viewModelScope.launch {
            val checkpoint = { if (!live()) throw CancellationException() }
            val result = try {
                val id = withContext(Dispatchers.IO) { saver.saveLink(link.url, link.operationId, SaveSource.MANUAL_LINK, checkpoint) }
                saved.remove<String>(PENDING_URL)
                saved.remove<String>(PENDING_OPERATION)
                if (!live()) {
                    PasteState.Idle
                } else {
                    Analytics.capture("article_saved")
                    PasteState.Saved(id)
                }
            } catch (error: CancellationException) {
                if (live()) throw error
                PasteState.Idle
            } catch (error: Exception) {
                val stage = SaveRefused.stage(error)
                if (!live()) {
                    PasteState.Idle
                } else {
                    Analytics.capture("save_failed", properties + ("stage" to stage))
                    if (stage == SaveRefused.PRO_REQUIRED) PasteState.ProRequired else PasteState.Failed
                }
            }
            _paste.value = if (pasteOpen) result else PasteState.Idle
        }
    }

    fun holdPastedLink(): Long {
        heldPaste = ++pasteTickets
        return heldPaste
    }

    fun releasePastedLink() {
        heldPaste = 0
        resumedPaste = null
    }

    fun resumePastedLink(ticket: Long, input: String) {
        if (ticket != heldPaste) return
        heldPaste = 0
        if (pasteOpen) savePastedLink(input) else resumedPaste = input
    }

    fun pasteOpened() {
        pasteOpen = true
        pasteShown()
        resumedPaste?.let {
            resumedPaste = null
            savePastedLink(it)
        }
    }

    fun pasteClosed() {
        pasteOpen = false
        pasteShown()
    }

    fun pasteShown() {
        if (_paste.value != PasteState.Saving) _paste.value = PasteState.Idle
    }

    private companion object {
        const val PENDING_URL = "pastedLinkUrl"
        const val PENDING_OPERATION = "pastedLinkOperation"
    }
}
