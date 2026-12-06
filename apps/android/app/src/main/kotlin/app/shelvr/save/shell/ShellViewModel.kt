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

data class Pending(val link: AppLink, val order: Int)

class ShellViewModel(private val saved: SavedStateHandle) : ViewModel() {
    private val _state = MutableStateFlow(ShellState.restore(saved[TAB], saved[ROUTES]))
    private val _arrival = MutableStateFlow(saved.get<Int>(ARRIVAL) ?: 0)
    private var link = restore(LINK, LINK_ORDER)
    private var push = restore(PUSH, PUSH_ORDER)
    private var pushAccount = saved.get<String>(PUSH_ACCOUNT)
    private var written = maxOf(link?.order ?: 0, push?.order ?: 0)
    private var received = written
    private var session = 0
    private val _pending = MutableStateFlow(newest())

    val state: StateFlow<ShellState> = _state.asStateFlow()
    val pending: StateFlow<Pending?> = _pending.asStateFlow()
    val arrival: StateFlow<Int> = _arrival.asStateFlow()

    fun receive(next: AppLink) {
        if (next.path == listOf("sign-in")) return
        link = Pending(next, ++received)
        written = received
        publish()
    }

    fun receivePush(next: AppLink, sentTo: String?, accountSentTo: suspend (String) -> String?) {
        if (sentTo == null || next.path == listOf("sign-in")) return
        val order = ++received
        val since = session
        viewModelScope.launch {
            val account = accountSentTo(sentTo) ?: return@launch
            if (since != session || order < written) return@launch
            push = Pending(next, order)
            pushAccount = account
            written = order
            publish()
        }
    }

    fun claim(account: String) {
        val owner = saved.get<String>(OWNER)
        if (owner != null && owner != account) update(ShellState())
        saved[OWNER] = account
        if (pushAccount != null && pushAccount != account) dropPush()
    }

    fun signedOut() {
        session += 1
        saved.remove<String>(OWNER)
        dropPush()
        update(ShellState())
    }

    fun takePending() {
        val next = newest() ?: return
        link = null
        push = null
        pushAccount = null
        publish()
        _arrival.value += 1
        saved[ARRIVAL] = _arrival.value
        update(_state.value.navigate(next.link))
    }

    private fun dropPush() {
        push = null
        pushAccount = null
        publish()
    }

    private fun newest() = listOfNotNull(link, push).maxByOrNull { it.order }

    private fun publish() {
        saved[LINK] = link?.link?.route
        saved[LINK_ORDER] = link?.order
        saved[PUSH] = push?.link?.route
        saved[PUSH_ORDER] = push?.order
        saved[PUSH_ACCOUNT] = pushAccount
        _pending.value = newest()
    }

    private fun restore(route: String, order: String): Pending? {
        val restored = saved.get<String>(route)?.let(AppLink::parse) ?: return null
        return Pending(restored, saved.get<Int>(order) ?: 0)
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
        const val LINK = "shell.pending"
        const val LINK_ORDER = "shell.pending.order"
        const val PUSH = "shell.pending.push-route"
        const val PUSH_ORDER = "shell.pending.push-order"
        const val PUSH_ACCOUNT = "shell.pending.account"
        const val ARRIVAL = "shell.arrival"
        const val OWNER = "shell.owner"
    }
}
