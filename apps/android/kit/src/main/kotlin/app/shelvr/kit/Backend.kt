package app.shelvr.kit

import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.AuthSessionException
import app.shelvr.kit.auth.AuthTokens
import app.shelvr.kit.auth.OAuthFlow
import app.shelvr.kit.auth.OAuthOutcome
import app.shelvr.kit.auth.SignInCredential
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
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

    private val _state = MutableStateFlow<State>(State.Starting)
    private val starting = Mutex()
    private var signingIn = false
    private var signingOut: Any? = null
    private val localSignOutListeners = CopyOnWriteArrayList<() -> Unit>()

    val state: StateFlow<State> = _state.asStateFlow()

    fun onLocalSignOut(listener: () -> Unit) {
        localSignOutListeners += listener
    }

    init {
        scope.launch(confined) {
            connection.authenticated.collect { authenticated ->
                if (!authenticated && _state.value is State.SignedIn && signingOut == null) _state.value = State.SignedOut
            }
        }
    }

    suspend fun start() = withContext(confined) {
        starting.withLock {
            if (_state.value is State.SignedIn || signingOut != null) return@withLock
            session.restore()
            if (!session.isSignedIn) {
                _state.value = State.SignedOut
                return@withLock
            }
            connect()
        }
    }

    suspend fun signIn(credential: SignInCredential) = withContext(confined) {
        if (_state.value != State.SignedOut || signingIn) throw AuthSessionException.SignInRefused()
        if (credential == SignInCredential.Anonymous && !environment.allowsAnonymousSignIn) {
            throw AuthSessionException.SignInRefused()
        }
        signingIn = true
        try {
            starting.withLock {
                session.signIn(credential)
                connect()
            }
        } finally {
            signingIn = false
        }
    }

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
        try {
            session.signOut {
                withContext(confined + NonCancellable) {
                    localSignOutListeners.forEach { runCatching(it) }
                    disconnect()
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
        val account = login.mapCatching { token -> AuthTokens.ownerId(token) ?: error("The token names no account") }
        if (!session.isSignedIn) {
            if (login.isSuccess) withContext(NonCancellable) { logOutConnection() }
            _state.value = State.SignedOut
            return
        }
        _state.value = account.fold(onSuccess = { State.SignedIn(it) }, onFailure = { State.Offline })
    }
}
