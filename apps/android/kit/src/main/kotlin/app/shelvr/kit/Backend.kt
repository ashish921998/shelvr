package app.shelvr.kit

import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.AuthSessionException
import app.shelvr.kit.auth.AuthTokens
import app.shelvr.kit.auth.OAuthFlow
import app.shelvr.kit.auth.OAuthOutcome
import app.shelvr.kit.auth.SignInCredential
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

interface ConvexConnection {
    val authenticated: Flow<Boolean>

    suspend fun login(): Result<String>

    suspend fun logout()
}

class Backend(
    val environment: AppEnvironment,
    private val session: AuthSession,
    private val oauth: OAuthFlow,
    private val connection: ConvexConnection,
    scope: CoroutineScope,
    private val confined: CoroutineContext = Dispatchers.IO.limitedParallelism(1),
) {
    sealed interface State {
        data object Starting : State

        data object SignedOut : State

        data class SignedIn(val userId: String) : State

        data object Offline : State
    }

    data class Session(val userId: String, val number: Long)

    private val _state = MutableStateFlow<State>(State.Starting)
    private val _sessions = MutableStateFlow(0L)
    private val transitions = Mutex()
    private var signingIn = false
    @Volatile private var signingOut: Any? = null
    private val localSignOutListeners = CopyOnWriteArrayList<(String?) -> Unit>()
    private var reconnecting: Job? = null

    val state: StateFlow<State> = _state.asStateFlow()
    val sessions: StateFlow<Long> = _sessions.asStateFlow()

    val currentSession: Session?
        get() {
            val signedIn = _state.value as? State.SignedIn ?: return null
            if (signingOut != null) return null
            return Session(signedIn.userId, _sessions.value)
        }

    fun onLocalSignOut(listener: (departing: String?) -> Unit) {
        localSignOutListeners += listener
    }

    init {
        scope.launch(confined) {
            connection.authenticated.collect { authenticated ->
                if (!authenticated && _state.value is State.SignedIn && signingOut == null) {
                    _state.value = if (session.isSignedIn) State.Offline else State.SignedOut
                }
            }
        }
    }

    suspend fun start() = withContext(confined) {
        if (signingOut != null) return@withContext
        transitions.withLock {
            if (_state.value is State.SignedIn || signingOut != null) return@withLock
            val readable = session.restore()
            if (signingOut != null) return@withLock
            if (!session.isSignedIn) {
                _state.value = if (readable) State.SignedOut else State.Offline
                return@withLock
            }
            coroutineScope {
                val attempt = launch { connect() }
                reconnecting = attempt
                attempt.join()
            }
            reconnecting = null
        }
    }

    suspend fun signIn(credential: SignInCredential) = withContext(confined) {
        if (_state.value != State.SignedOut || signingIn || signingOut != null) throw AuthSessionException.SignInRefused()
        if (credential == SignInCredential.Anonymous && !environment.allowsAnonymousSignIn) {
            throw AuthSessionException.SignInRefused()
        }
        signingIn = true
        try {
            transitions.withLock {
                if (_state.value != State.SignedOut || signingOut != null) throw AuthSessionException.SignInRefused()
                session.signIn(credential)
                connect()
            }
        } finally {
            signingIn = false
        }
    }

    suspend fun <T> withAccount(block: (userId: String?) -> T): T? = session.withAccount(block)

    suspend fun startOAuth(provider: String): String = oauth.start(provider)

    suspend fun completeOAuth(callback: String): OAuthOutcome {
        start()
        return oauth.complete(callback) { signIn(it) }
    }

    fun isOAuthCallback(uri: String): Boolean = oauth.isCallback(uri)

    suspend fun browserClosed(): Boolean = oauth.cancel()

    suspend fun signOut() = withContext(confined) {
        val current = _state.value
        if ((current !is State.SignedIn && current != State.Offline) || signingOut != null) return@withContext
        val attempt = Any()
        signingOut = attempt
        reconnecting?.cancel()
        try {
            session.signOut { departing ->
                withContext(confined + NonCancellable) {
                    localSignOutListeners.forEach { runCatching { it(departing) } }
                    transitions.withLock { disconnect() }
                }
            }
        } finally {
            if (signingOut === attempt) signingOut = null
        }
    }

    private suspend fun disconnect() {
        try {
            logOutConnection()
        } finally {
            _state.value = State.SignedOut
            signingOut = null
        }
    }

    private suspend fun logOutConnection() {
        try {
            connection.logout()
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
        }
    }

    private suspend fun connect() {
        val login = connection.login()
        if (signingOut != null) return
        val account = login.mapCatching { token -> AuthTokens.ownerId(token) ?: error("The token names no account") }
        if (!session.isSignedIn) {
            if (login.isSuccess) withContext(NonCancellable) { logOutConnection() }
            _state.value = State.SignedOut
            return
        }
        val next = account.fold(onSuccess = { State.SignedIn(it) }, onFailure = { State.Offline })
        if (next is State.SignedIn) _sessions.value += 1
        _state.value = next
    }
}
