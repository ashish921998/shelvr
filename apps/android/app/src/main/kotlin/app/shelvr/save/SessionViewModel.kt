package app.shelvr.save

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.Backend
import app.shelvr.kit.account.AccountDeletion
import app.shelvr.kit.auth.OAuthOutcome
import app.shelvr.kit.auth.SignInCredential
import app.shelvr.kit.offlineNotice
import app.shelvr.kit.onboarding.WelcomeHandoff
import app.shelvr.kit.onboarding.WelcomePurpose
import app.shelvr.save.platform.Analytics
import dev.convex.android.WebSocketState
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class CurrentUser(@SerialName("_id") val id: String)

sealed interface LiveAccount {
    data object Waiting : LiveAccount

    data class Matches(val id: String) : LiveAccount

    data object Unauthenticated : LiveAccount

    data class Other(val id: String) : LiveAccount

    data class Error(val message: String) : LiveAccount
}

data class LiveRead(val account: LiveAccount, val subscription: Int)

@OptIn(ExperimentalCoroutinesApi::class)
class SessionViewModel(application: Application, private val saved: SavedStateHandle) : AndroidViewModel(application) {
    private val app = application as ShelvrApplication
    private val backend: Backend = app.backend
    private val _busy = MutableStateFlow(false)
    private val _failed = MutableStateFlow(false)
    private var running = 0
    private val subscriptions = AtomicInteger()
    private val deletion = AccountDeletion()
    private val _signingOut = MutableStateFlow(false)
    private val _signOutFailed = MutableStateFlow(false)
    private val _deleting = MutableStateFlow(false)
    private val _signOutHeld = MutableStateFlow(false)
    private val _deleteFailed = MutableStateFlow(false)

    val allowsAnonymousSignIn = backend.environment.allowsAnonymousSignIn
    val state: StateFlow<Backend.State> = backend.state
    val busy: StateFlow<Boolean> = _busy.asStateFlow()
    val failed: StateFlow<Boolean> = _failed.asStateFlow()
    val connection: StateFlow<WebSocketState> = app.client.webSocketStateFlow
    val signingOut: StateFlow<Boolean> = _signingOut.asStateFlow()
    val signOutFailed: StateFlow<Boolean> = _signOutFailed.asStateFlow()
    val deleting: StateFlow<Boolean> = _deleting.asStateFlow()
    val signOutHeld: StateFlow<Boolean> = _signOutHeld.asStateFlow()
    val deleteFailed: StateFlow<Boolean> = _deleteFailed.asStateFlow()

    val liveAccount: StateFlow<LiveRead> = backend.state
        .flatMapLatest { if (it is Backend.State.SignedIn) currentUser(it.userId) else flowOf(LiveRead(LiveAccount.Waiting, 0)) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000, replayExpirationMillis = 0), LiveRead(LiveAccount.Waiting, 0))

    val offline: StateFlow<Boolean> = offlineNotice(
        signedIn = backend.state.map { it is Backend.State.SignedIn },
        network = application.networkAvailability(),
        connected = connection.map { it == WebSocketState.CONNECTED },
    ).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000, replayExpirationMillis = 0), false)

    private fun currentUser(expected: String): Flow<LiveRead> = flow {
        val subscription = subscriptions.incrementAndGet()
        emit(LiveRead(LiveAccount.Waiting, subscription))
        emitAll(
            app.client.subscribe<CurrentUser?>("users:getCurrentUser").map { result ->
                val account = result.fold(
                    onSuccess = { user ->
                        when {
                            user == null -> LiveAccount.Unauthenticated
                            user.id == expected -> LiveAccount.Matches(user.id)
                            else -> LiveAccount.Other(user.id)
                        }
                    },
                    onFailure = { LiveAccount.Error(it.javaClass.simpleName) },
                )
                LiveRead(account, subscription)
            },
        )
    }

    private var awaitingBrowser: Boolean
        get() = saved[AWAITING_BROWSER] ?: false
        set(value) {
            saved[AWAITING_BROWSER] = value
        }

    fun signIn(provider: String, welcome: WelcomePurpose?, open: (String) -> Boolean) = run {
        _failed.value = false
        stage(welcome)
        val url = backend.startOAuth(provider)
        awaitingBrowser = true
        if (!open(url)) {
            awaitingBrowser = false
            backend.browserClosed()
            _failed.value = true
        }
    }

    fun signInAnonymously(welcome: WelcomePurpose?) = run {
        _failed.value = false
        stage(welcome)
        backend.signIn(SignInCredential.Anonymous)
    }

    fun reconnect() {
        viewModelScope.launch { backend.start() }
    }

    fun signOut() {
        if (_signingOut.value || _signOutHeld.value) return
        _signingOut.value = true
        _signOutFailed.value = false
        viewModelScope.launch {
            try {
                backend.signOut()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                Analytics.failure("sign_out_failed")
                _signOutFailed.value = true
            } finally {
                _signingOut.value = false
            }
        }
    }

    fun deleteAccount() {
        if (_deleting.value) return
        val account = backend.currentSession?.userId ?: return
        _deleting.value = true
        _signOutHeld.value = true
        _deleteFailed.value = false
        val release = viewModelScope.launch {
            backend.state.first { it == Backend.State.SignedOut }
            _signOutHeld.value = false
        }
        viewModelScope.launch {
            try {
                deletion.perform(
                    allowed = backend.currentSession?.userId == account,
                    request = { app.client.mutation<JsonElement?>("users:deleteCurrentUserAccount") },
                    afterAcceptance = { backend.signOut() },
                )
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                Analytics.failure("account_deletion_failed")
                _deleteFailed.value = true
            } finally {
                release.cancel()
                _signOutHeld.value = false
                _deleting.value = false
            }
        }
    }

    private suspend fun stage(welcome: WelcomePurpose?) {
        app.onboarding.io { WelcomeHandoff.stage(welcome, this) }
    }

    fun handleLink(uri: String): Boolean {
        if (!backend.isOAuthCallback(uri)) return false
        awaitingBrowser = false
        run {
            _failed.value = false
            when (backend.completeOAuth(uri)) {
                OAuthOutcome.SignedIn, OAuthOutcome.NoPendingSignIn, OAuthOutcome.NotOurs -> Unit
                OAuthOutcome.Stale, OAuthOutcome.Denied, is OAuthOutcome.Failed -> _failed.value = true
            }
        }
        return true
    }

    fun browserReturned() {
        if (!awaitingBrowser) return
        awaitingBrowser = false
        viewModelScope.launch { backend.browserClosed() }
    }

    private fun run(work: suspend () -> Unit) {
        viewModelScope.launch {
            _busy.value = ++running > 0
            try {
                work()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                _failed.value = true
            } finally {
                _busy.value = --running > 0
            }
        }
    }

    private companion object {
        const val AWAITING_BROWSER = "awaitingBrowser"
    }
}
