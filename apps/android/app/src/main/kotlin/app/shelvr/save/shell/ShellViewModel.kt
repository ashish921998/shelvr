package app.shelvr.save.shell

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.links.AppLink
import app.shelvr.kit.links.HomeTab
import app.shelvr.kit.links.ShellState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class ShellViewModel(private val saved: SavedStateHandle) : ViewModel() {
    private val _state = MutableStateFlow(ShellState.restore(saved[TAB], saved[ROUTES]))
    private val _pending = MutableStateFlow(saved.get<String>(PENDING)?.let { AppLink.parse(it) })
    private val _arrival = MutableStateFlow(saved.get<Int>(ARRIVAL) ?: 0)
    private var session = 0
    private var received = 0
    private var written = 0

    val state: StateFlow<ShellState> = _state.asStateFlow()
    val pending: StateFlow<AppLink?> = _pending.asStateFlow()
    val arrival: StateFlow<Int> = _arrival.asStateFlow()

    fun receive(link: AppLink) {
        if (link.path == listOf("sign-in")) return
        write(++received, link, pushAccount = null)
    }

    fun receivePush(link: AppLink, sentTo: String?, accountSentTo: suspend (String) -> String?) {
        if (sentTo == null || link.path == listOf("sign-in")) return
        val order = ++received
        val since = session
        viewModelScope.launch {
            val account = accountSentTo(sentTo) ?: return@launch
            if (since == session) write(order, link, account)
        }
    }

    private fun write(order: Int, link: AppLink, pushAccount: String?) {
        if (order < written) return
        written = order
        _pending.value = link
        saved[PENDING] = link.route
        saved[PENDING_ACCOUNT] = pushAccount
    }

    fun claim(account: String) {
        val owner = saved.get<String>(OWNER)
        if (owner != null && owner != account) update(ShellState())
        if (saved.get<String>(PENDING_ACCOUNT).let { it != null && it != account }) clearPending()
        saved[OWNER] = account
    }

    fun signedOut() {
        session += 1
        saved.remove<String>(OWNER)
        if (saved.get<String>(PENDING_ACCOUNT) != null) clearPending()
        update(ShellState())
    }

    fun takePending() {
        val link = _pending.value ?: return
        clearPending()
        _arrival.value += 1
        saved[ARRIVAL] = _arrival.value
        update(_state.value.navigate(link))
    }

    private fun clearPending() {
        _pending.value = null
        saved.remove<String>(PENDING)
        saved.remove<String>(PENDING_ACCOUNT)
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
        const val PENDING_ACCOUNT = "shell.pending.account"
        const val ARRIVAL = "shell.arrival"
        const val OWNER = "shell.owner"
    }
}
