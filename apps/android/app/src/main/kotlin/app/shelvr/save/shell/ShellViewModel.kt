package app.shelvr.save.shell

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import app.shelvr.kit.links.AppLink
import app.shelvr.kit.links.HomeTab
import app.shelvr.kit.links.ShellState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class ShellViewModel(private val saved: SavedStateHandle) : ViewModel() {
    private val _state = MutableStateFlow(ShellState.restore(saved[TAB], saved[ROUTES]))
    private val _pending = MutableStateFlow(saved.get<String>(PENDING)?.let { AppLink.parse(it) })

    val state: StateFlow<ShellState> = _state.asStateFlow()
    val pending: StateFlow<AppLink?> = _pending.asStateFlow()

    fun receive(link: AppLink) {
        if (link.path == listOf("sign-in")) return
        _pending.value = link
        saved[PENDING] = link.route
    }

    fun claim(account: String) {
        val owner = saved.get<String>(OWNER)
        if (owner != null && owner != account) update(ShellState())
        saved[OWNER] = account
    }

    fun signedOut() {
        saved.remove<String>(OWNER)
        update(ShellState())
    }

    fun takePending() {
        val link = _pending.value ?: return
        _pending.value = null
        saved.remove<String>(PENDING)
        update(_state.value.navigate(link))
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
        const val OWNER = "shell.owner"
    }
}
