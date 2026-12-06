package app.shelvr.save.shell

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import app.shelvr.kit.links.AppLink
import app.shelvr.kit.links.HomeTab
import app.shelvr.kit.links.ShellState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class Pending(val link: AppLink, val sentTo: String?, val id: Int)

class ShellViewModel(private val saved: SavedStateHandle) : ViewModel() {
    private val _state = MutableStateFlow(ShellState.restore(saved[TAB], saved[ROUTES]))
    private val _pending = MutableStateFlow(
        saved.get<String>(PENDING)?.let(AppLink::parse)?.let { Pending(it, saved[PENDING_SENT_TO], saved[PENDING_ID] ?: 0) },
    )
    private val _arrival = MutableStateFlow(saved.get<Int>(ARRIVAL) ?: 0)
    private var signedOut = false

    val state: StateFlow<ShellState> = _state.asStateFlow()
    val pending: StateFlow<Pending?> = _pending.asStateFlow()
    val arrival: StateFlow<Int> = _arrival.asStateFlow()

    fun receive(link: AppLink, push: Boolean = false, sentTo: String? = null) {
        if (link.path == listOf("sign-in") || (push && (signedOut || sentTo == null))) return
        val id = (saved.get<Int>(PENDING_ID) ?: 0) + 1
        _pending.value = Pending(link, sentTo, id)
        saved[PENDING] = link.route
        saved[PENDING_PUSH] = push
        saved[PENDING_SENT_TO] = sentTo
        saved[PENDING_ID] = id
    }

    fun claim(account: String) {
        signedOut = false
        val owner = saved.get<String>(OWNER)
        if (owner != null && owner != account) update(ShellState())
        saved[OWNER] = account
    }

    fun signedOut() {
        signedOut = true
        saved.remove<String>(OWNER)
        if (saved.get<Boolean>(PENDING_PUSH) == true) clearPending()
        update(ShellState())
    }

    suspend fun takePending(sentToThisSession: suspend (String) -> Boolean) {
        val current = _pending.value ?: return
        val accepted = current.sentTo?.let { sentToThisSession(it) } ?: true
        if (_pending.value != current) return
        clearPending()
        if (!accepted) return
        _arrival.value += 1
        saved[ARRIVAL] = _arrival.value
        update(_state.value.navigate(current.link))
    }

    private fun clearPending() {
        _pending.value = null
        saved.remove<String>(PENDING)
        saved.remove<Boolean>(PENDING_PUSH)
        saved.remove<String>(PENDING_SENT_TO)
    }

    fun open(route: String) {
        AppLink.parse(route)?.let { update(_state.value.open(it)) }
    }

    fun open(link: AppLink) = update(_state.value.open(link))

    fun select(tab: HomeTab) = update(_state.value.select(tab))

    fun back() = update(_state.value.back())

    fun goOut(mapCity: String?) = open(_state.value.goOut(mapCity))

    private fun update(next: ShellState) {
        _state.value = next
        saved[TAB] = next.tab.name
        saved[ROUTES] = ArrayList(next.routes)
    }

    private companion object {
        const val TAB = "shell.tab"
        const val ROUTES = "shell.routes"
        const val PENDING = "shell.pending"
        const val PENDING_PUSH = "shell.pending.push"
        const val PENDING_SENT_TO = "shell.pending.sent-to"
        const val PENDING_ID = "shell.pending.id"
        const val ARRIVAL = "shell.arrival"
        const val OWNER = "shell.owner"
    }
}
