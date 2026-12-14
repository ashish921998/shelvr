package app.shelvr.save.shell

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.library.ReviewPrompt
import app.shelvr.kit.links.AppLink
import app.shelvr.kit.links.HomeTab
import app.shelvr.kit.links.ShellState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class Pending(val link: AppLink, val order: Int)

typealias PushOpened = (properties: Map<String, String>, account: String) -> Unit

private data class PushCheck(val order: Int, val sentTo: String, val route: String, val properties: Map<String, String>) {
    fun encoded() = "$order\t$sentTo\t${properties.entries.joinToString(",") { "${it.key}=${it.value}" }}\t$route"

    companion object {
        fun decode(text: String): PushCheck? {
            val parts = text.split('\t', limit = 4)
            val order = parts.first().toIntOrNull() ?: return null
            return when (parts.size) {
                3 -> PushCheck(order, parts[1], parts[2], emptyMap())
                4 -> PushCheck(order, parts[1], parts[3], properties(parts[2]))
                else -> null
            }
        }

        private fun properties(text: String): Map<String, String> =
            text.split(',').filter { '=' in it }.associate { it.substringBefore('=') to it.substringAfter('=') }
    }
}

class ShellViewModel(private val saved: SavedStateHandle) : ViewModel() {
    private val _state = MutableStateFlow(ShellState.restore(saved[TAB], saved[ROUTES], saved[OVERLAYS], saved.get<Int>(BILLING_FROM)))
    private val _arrival = MutableStateFlow(saved.get<Int>(ARRIVAL) ?: 0)
    private var link = restore(LINK, LINK_ORDER)
    private var push = restore(PUSH, PUSH_ORDER)
    private var pushAccount = saved.get<String>(PUSH_ACCOUNT)
    private var written = maxOf(saved.get<Int>(WRITTEN) ?: 0, link?.order ?: 0, push?.order ?: 0)
    private val checks = saved.get<ArrayList<String>>(CHECKS).orEmpty().mapNotNull(PushCheck::decode).toMutableList()
    private var unresumed = checks.toList()
    private var received = maxOf(written, checks.maxOfOrNull { it.order } ?: 0)
    private var session = 0
    private val _pending = MutableStateFlow(newest())

    val state: StateFlow<ShellState> = _state.asStateFlow()
    val pending: StateFlow<Pending?> = _pending.asStateFlow()
    val arrival: StateFlow<Int> = _arrival.asStateFlow()
    private val _savedLink = MutableStateFlow<String?>(null)
    val savedLink: StateFlow<String?> = _savedLink.asStateFlow()
    private val _returnedFromSave = MutableStateFlow(false)
    val returnedFromSave: StateFlow<Boolean> = _returnedFromSave.asStateFlow()

    fun receive(next: AppLink) {
        if (next.path == listOf("sign-in")) return
        link = Pending(next, ++received)
        written = received
        publish()
    }

    fun receivePush(
        next: AppLink,
        sentTo: String?,
        properties: Map<String, String> = emptyMap(),
        opened: PushOpened = { _, _ -> },
        accountSentTo: suspend (String) -> String?,
    ) {
        if (sentTo == null || '\t' in sentTo || next.path == listOf("sign-in")) return
        val check = PushCheck(++received, sentTo, next.route, properties)
        checks += check
        saveChecks()
        run(check, accountSentTo, opened)
    }

    fun resumePushChecks(opened: PushOpened = { _, _ -> }, accountSentTo: suspend (String) -> String?) {
        val restored = unresumed
        unresumed = emptyList()
        restored.forEach { run(it, accountSentTo, opened) }
    }

    private fun run(check: PushCheck, accountSentTo: suspend (String) -> String?, opened: PushOpened) {
        val since = session
        viewModelScope.launch {
            val account = accountSentTo(check.sentTo)
            checks -= check
            saveChecks()
            val next = AppLink.parse(check.route)
            if (account != null && next != null && since == session && check.properties.isNotEmpty()) opened(check.properties, account)
            if (account == null || next == null || since != session || check.order < written) return@launch
            push = Pending(next, check.order)
            pushAccount = account
            written = check.order
            publish()
        }
    }

    private fun saveChecks() {
        saved[CHECKS] = ArrayList(checks.map { it.encoded() })
    }

    fun claim(account: String) {
        val owner = saved.get<String>(OWNER)
        if (owner != null && owner != account) {
            _savedLink.value = null
            update(ShellState())
        }
        saved[OWNER] = account
        if (pushAccount != null && pushAccount != account) dropPush()
    }

    fun signedOut() {
        session += 1
        checks.clear()
        unresumed = emptyList()
        saveChecks()
        saved.remove<String>(OWNER)
        dropPush()
        _savedLink.value = null
        update(ShellState())
    }

    fun takePending() {
        val next = newest() ?: return
        link = null
        push = null
        pushAccount = null
        publish()
        val navigated = _state.value.navigate(next.link)
        if (!_state.value.keepsScreens(next.link, navigated)) {
            _arrival.value += 1
            saved[ARRIVAL] = _arrival.value
        }
        update(navigated)
    }

    fun dropLink() {
        link = null
        publish()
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
        saved[WRITTEN] = written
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

    fun leave(arrival: Int, depth: Int, link: AppLink) {
        if (_arrival.value == arrival) update(_state.value.leave(depth, link))
    }

    fun close(id: Int) = update(_state.value.close(id))

    fun closeBilling() = update(_state.value.closeBilling())

    fun goOut(mapCity: String?) = open(_state.value.goOut(mapCity))

    fun linkSaved(id: String) {
        update(_state.value.copy(stack = emptyList()))
        _savedLink.value = id
    }

    fun spotsSaved(id: String) = update(_state.value.copy(stack = listOf(AppLink(listOf("spots", id)))))

    fun spotsFinished(link: AppLink, city: String?) {
        if (_state.value.stack.lastOrNull() != link) return
        val home = _state.value.copy(tab = HomeTab.MAP, stack = emptyList())
        update(city?.let { home.open(AppLink(listOf("city", it))) } ?: home)
    }

    fun spotsSkipped(link: AppLink) {
        if (_state.value.stack.lastOrNull() == link) link.path.getOrNull(1)?.let(::linkSaved)
    }

    fun savedLinkShown(id: String) {
        _savedLink.compareAndSet(id, null)
    }

    private fun update(next: ShellState) {
        val previous = _state.value
        if (next.stack != previous.stack) {
            _returnedFromSave.value = ReviewPrompt.returnedFromSave(previous.stack, next.stack)
        } else if (next.overlays.size > previous.overlays.size || (next.billing && !previous.billing)) {
            _returnedFromSave.value = false
        }
        _state.value = next
        saved[TAB] = next.tab.name
        saved[ROUTES] = ArrayList(next.routes)
        saved[OVERLAYS] = ArrayList(next.savedOverlays)
        saved[BILLING_FROM] = next.billingFrom
    }

    private companion object {
        const val TAB = "shell.tab"
        const val ROUTES = "shell.routes"
        const val OVERLAYS = "shell.overlays"
        const val BILLING_FROM = "shell.billing-from"
        const val LINK = "shell.pending"
        const val LINK_ORDER = "shell.pending.order"
        const val PUSH = "shell.pending.push-route"
        const val PUSH_ORDER = "shell.pending.push-order"
        const val PUSH_ACCOUNT = "shell.pending.account"
        const val ARRIVAL = "shell.arrival"
        const val OWNER = "shell.owner"
        const val CHECKS = "shell.push-checks"
        const val WRITTEN = "shell.written"
    }
}
