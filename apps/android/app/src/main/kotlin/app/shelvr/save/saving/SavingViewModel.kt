package app.shelvr.save.saving

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.Backend
import app.shelvr.kit.saving.PastedLink
import app.shelvr.kit.saving.PendingShare
import app.shelvr.kit.saving.SaveRefused
import app.shelvr.kit.saving.SaveSource
import app.shelvr.kit.saving.ShareInboxException
import app.shelvr.kit.saving.ShareInboxProcessor
import app.shelvr.save.ShelvrApplication
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

class SavingViewModel(application: Application, private val saved: SavedStateHandle) : AndroidViewModel(application) {
    sealed interface PasteState {
        data object Idle : PasteState

        data object Saving : PasteState

        data object Saved : PasteState

        data object NotALink : PasteState

        data object ProRequired : PasteState

        data object Failed : PasteState
    }

    private val app = application as ShelvrApplication
    private val backend: Backend = app.backend
    private val inbox = ShareInboxStore.inbox(application)
    private val saver = ConvexShareSaver(app.client, backend.userId, ShareInboxStore.debugFault(application))
    private val processor = ShareInboxProcessor(inbox, saver)
    private val _failure = MutableStateFlow<ShareInboxProcessor.Failure?>(null)
    private val _savedShares = MutableSharedFlow<Int>(extraBufferCapacity = 4)
    private val _paste = MutableStateFlow<PasteState>(PasteState.Idle)
    private var draining: Job? = null
    private var foreground = false
    private var lastOwner: String? = null
    private var drainAgain = false

    val failure: StateFlow<ShareInboxProcessor.Failure?> = _failure.asStateFlow()
    val savedShares: SharedFlow<Int> = _savedShares
    val paste: StateFlow<PasteState> = _paste.asStateFlow()

    init {
        viewModelScope.launch {
            combine(backend.status, backend.userId) { status, id -> status to id }.distinctUntilChanged().collect { (status, id) ->
                if (status == Backend.Status.SIGNED_OUT || id != null) {
                    if (id != lastOwner) {
                        lastOwner = id
                        _failure.value = null
                    }
                    runCatching { processor.updateOwner() }
                }
                if (status == Backend.Status.SIGNED_OUT) runCatching { inbox.prune(null) }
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
        _failure.value = null
    }

    fun discard(share: PendingShare) {
        _failure.value = null
        runCatching { share.discard() }
        drain()
    }

    fun copyNote(share: PendingShare, copy: (String) -> Boolean) {
        val owner = backend.userId.value ?: return
        if (runCatching { share.copyAndRemoveNote(owner, copy) }.getOrDefault(false)) {
            _failure.value = null
            drain()
        }
    }

    private fun drain() {
        if (!foreground || backend.userId.value == null || _failure.value != null) return
        if (draining?.isActive == true) {
            drainAgain = true
            return
        }
        draining = viewModelScope.launch {
            do {
                drainAgain = false
                val owner = backend.userId.value ?: break
                val result = drainOnce(owner)
                if (backend.userId.value == owner) _failure.value = result
            } while (drainAgain && foreground && _failure.value == null)
        }
    }

    private suspend fun drainOnce(owner: String): ShareInboxProcessor.Failure? = try {
        processor.drain(owner) { if (it is ShareInboxProcessor.Event.Saved) _savedShares.tryEmit(it.count) }
    } catch (error: CancellationException) {
        throw error
    } catch (_: ShareInboxException.OwnerChanged) {
        null
    } catch (_: Exception) {
        if (backend.userId.value == owner) ShareInboxProcessor.Failure() else null
    }

    fun savePastedLink(input: String) {
        if (_paste.value == PasteState.Saving) return
        val owner = backend.userId.value ?: return
        val prior = saved.get<String>(PENDING_URL)?.let { url -> saved.get<String>(PENDING_OPERATION)?.let { PastedLink(url, it) } }
        val link = PastedLink.parse(input, retrying = prior)
        if (link == null) {
            _paste.value = PasteState.NotALink
            return
        }
        saved[PENDING_URL] = link.url
        saved[PENDING_OPERATION] = link.operationId
        _paste.value = PasteState.Saving
        viewModelScope.launch {
            val checkpoint = { if (backend.userId.value != owner) throw CancellationException() }
            _paste.value = try {
                saver.saveLink(link.url, link.operationId, SaveSource.MANUAL_LINK, checkpoint)
                saved.remove<String>(PENDING_URL)
                saved.remove<String>(PENDING_OPERATION)
                PasteState.Saved
            } catch (error: CancellationException) {
                if (backend.userId.value == owner) throw error
                PasteState.Idle
            } catch (error: Exception) {
                if (SaveRefused.stage(error) == SaveRefused.PRO_REQUIRED) PasteState.ProRequired else PasteState.Failed
            }
        }
    }

    fun pasteShown() {
        if (_paste.value != PasteState.Saving) _paste.value = PasteState.Idle
    }

    private companion object {
        const val PENDING_URL = "pastedLinkUrl"
        const val PENDING_OPERATION = "pastedLinkOperation"
    }
}
