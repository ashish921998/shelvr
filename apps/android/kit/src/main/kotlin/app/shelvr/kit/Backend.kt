package app.shelvr.kit

import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.AuthSessionException
import app.shelvr.kit.auth.AuthTokens
import app.shelvr.kit.auth.OAuthFlow
import app.shelvr.kit.auth.OAuthOutcome
import app.shelvr.kit.auth.SignInCredential
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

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
) {
    enum class Status { STARTING, SIGNED_OUT, SIGNED_IN, OFFLINE }

    private val _status = MutableStateFlow(Status.STARTING)
    private val _userId = MutableStateFlow<String?>(null)
    private val starting = Mutex()
    private var signingIn = false
    private var signingOut = false

    val status: StateFlow<Status> = _status.asStateFlow()

    val userId: StateFlow<String?> = _userId.asStateFlow()

    init {
        scope.launch {
            connection.authenticated.collect { authenticated ->
                if (!authenticated && _status.value == Status.SIGNED_IN && !signingOut) {
                    _userId.value = null
                    _status.value = Status.SIGNED_OUT
                }
            }
        }
    }

    suspend fun start() {
        starting.withLock {
            if (_status.value == Status.SIGNED_IN) return
            session.restore()
            if (!session.isSignedIn) {
                _status.value = Status.SIGNED_OUT
                return
            }
            connect()
        }
    }

    suspend fun signIn(credential: SignInCredential) {
        if (_status.value != Status.SIGNED_OUT || signingIn) throw AuthSessionException.SignInRefused()
        if (credential == SignInCredential.Anonymous && !environment.allowsAnonymousSignIn) {
            throw AuthSessionException.SignInRefused()
        }
        signingIn = true
        try {
            session.signIn(credential)
            connect()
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

    fun browserClosed(): Boolean = oauth.cancel()

    suspend fun signOut() {
        if (_status.value != Status.SIGNED_IN || signingOut) return
        signingOut = true
        try {
            session.signOut { disconnect() }
        } catch (error: Exception) {
            signingOut = false
            throw error
        }
    }

    private suspend fun disconnect() {
        connection.logout()
        _userId.value = null
        _status.value = Status.SIGNED_OUT
        signingOut = false
    }

    private suspend fun connect() {
        connection.login().fold(
            onSuccess = { token ->
                _userId.value = AuthTokens.ownerId(token)
                _status.value = Status.SIGNED_IN
            },
            onFailure = {
                _userId.value = null
                _status.value = if (session.isSignedIn) Status.OFFLINE else Status.SIGNED_OUT
            },
        )
    }
}
