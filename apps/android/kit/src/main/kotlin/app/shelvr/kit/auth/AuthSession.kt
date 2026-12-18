package app.shelvr.kit.auth

import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

sealed interface SignInCredential {
    val request: SignInRequest

    class OAuthCode(val provider: String, val code: String, val verifier: String) : SignInCredential {
        override val request: SignInRequest
            get() = SignInRequest(provider = provider, params = mapOf("code" to code), verifier = verifier)

        override fun toString(): String = "OAuthCode($provider)"
    }

    data object Anonymous : SignInCredential {
        override val request: SignInRequest get() = SignInRequest(provider = "anonymous")
    }
}

data class OAuthStart(val url: String, val verifier: String) {
    override fun toString(): String = "OAuthStart($url)"
}

sealed class AuthSessionException(message: String) : Exception(message) {
    class NotSignedIn : AuthSessionException("Not signed in")

    class SignInRefused : AuthSessionException("Sign-in was refused")

    class MissingRedirect : AuthSessionException("The provider page is missing")

    class SessionStorageUnavailable : AuthSessionException("The session could not be stored")
}

class AuthSession(
    private val transport: AuthTransport,
    private val vault: TokenVault,
    private val signOutMarker: SignOutMarker? = null,
    private val now: () -> Long = System::currentTimeMillis,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    private val confined: CoroutineContext = Dispatchers.IO.limitedParallelism(1),
) {
    private class Held(val tokens: AuthTokens, val receivedAt: Long?)

    @Volatile private var held: Held? = null
    private var refresh: Deferred<Result<AuthTokens?>>? = null
    private var lastReconnect: Pair<String, Long>? = null
    private var unsaved = false

    val isSignedIn: Boolean get() = held != null

    val cachedAccountId: String?
        get() = held?.let { AuthTokens.ownerId(it.tokens.token) }

    suspend fun signIn(credential: SignInCredential, beforeStoring: (AuthTokens) -> Unit = {}) {
        val fresh = transport.signIn(credential.request).tokens ?: throw AuthSessionException.SignInRefused()
        currentCoroutineContext().ensureActive()
        beforeStoring(fresh)
        withContext(confined) {
            if (signOutMarker?.state == SignOutMarker.State.INACCESSIBLE || !vault.write(fresh)) {
                throw AuthSessionException.SessionStorageUnavailable()
            }
            if (runCatching { signOutMarker?.clear() }.isFailure) throw AuthSessionException.SessionStorageUnavailable()
            setTokens(fresh)
            unsaved = false
        }
    }

    suspend fun startOAuth(provider: String, redirectTo: String): OAuthStart {
        val response = transport.signIn(SignInRequest(provider = provider, params = mapOf("redirectTo" to redirectTo)))
        val redirect = response.redirect ?: throw AuthSessionException.MissingRedirect()
        val verifier = response.verifier ?: throw AuthSessionException.MissingRedirect()
        return OAuthStart(redirect, verifier)
    }

    suspend fun restore(): Boolean = withContext(confined) { restoreHeld() }

    suspend fun storedToken(): String? = withContext(confined) {
        if (restoreHeld()) held?.tokens?.token else null
    }

    private fun restoreHeld(): Boolean = when (signOutMarker?.state ?: SignOutMarker.State.ABSENT) {
        SignOutMarker.State.PENDING -> {
            forgetSession()
            true
        }
        SignOutMarker.State.INACCESSIBLE -> false
        SignOutMarker.State.ABSENT -> {
            if (held == null) held = (runCatching { vault.readStrict() }.getOrElse { return false })?.let { Held(it, null) }
            true
        }
    }

    suspend fun <T> withAccount(block: (accountId: String?) -> T): T? = withContext(confined) {
        if (!restoreHeld()) return@withContext null
        val marker = signOutMarker?.state ?: SignOutMarker.State.ABSENT
        val accountId = held?.tokens?.token?.let(AuthTokens::ownerId)?.takeIf { marker == SignOutMarker.State.ABSENT }
        block(accountId)
    }

    suspend fun validToken(reconnecting: Boolean = false): String? = withContext(confined) {
        val current = held ?: return@withContext null
        if (unsaved) unsaved = !vault.write(current.tokens)
        val force = reconnecting && wasRefused(current.tokens.token)
        val token = token(current, force)
        if (reconnecting) lastReconnect = token?.let { it to now() }
        token
    }

    private fun wasRefused(token: String): Boolean {
        val last = lastReconnect ?: return false
        if (last.first != token || now() - last.second >= REFUSAL_WINDOW_MILLIS) return false
        val receivedAt = held?.receivedAt ?: return true
        val age = now() - receivedAt
        return age > FRESH_TOKEN_MILLIS || age < 0
    }

    private suspend fun token(current: Held, force: Boolean): String? {
        val lifetime = current.tokens.lifetimeMillis
        if (!force && current.receivedAt != null && lifetime != null &&
            current.receivedAt + lifetime - now() > REFRESH_MARGIN_MILLIS
        ) {
            return current.tokens.token
        }
        return try {
            refreshed()?.token
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            held?.tokens?.token ?: throw error
        }
    }

    suspend fun signOut(onLocalSignOut: suspend (departing: String?) -> Unit = {}) {
        val token = withContext(confined + NonCancellable) {
            runCatching { signOutMarker?.record() }
            val token = held?.tokens?.token
            refresh = null
            forgetSession()
            onLocalSignOut(token)
            token
        } ?: return
        try {
            transport.signOut(token)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
        }
    }

    private fun forgetSession() {
        setTokens(null)
        unsaved = false
        if (vault.write(null)) runCatching { signOutMarker?.clear() }
    }

    private suspend fun refreshed(): AuthTokens? {
        val task = refresh?.takeIf { it.isActive } ?: run {
            val refreshToken = held?.tokens?.refreshToken ?: return null
            scope.async(confined) { runCatching { exchange(refreshToken) } }.also { refresh = it }
        }
        return task.await().getOrThrow()
    }

    private suspend fun exchange(refreshToken: String): AuthTokens? {
        val fresh = transport.signIn(SignInRequest(refreshToken = refreshToken)).tokens
        return when {
            held?.tokens?.refreshToken != refreshToken -> held?.tokens
            fresh == null -> {
                runCatching { signOutMarker?.record() }
                forgetSession()
                null
            }
            else -> {
                unsaved = !vault.write(fresh)
                setTokens(fresh)
                fresh
            }
        }
    }

    private fun setTokens(fresh: AuthTokens?) {
        held = fresh?.let { Held(it, now()) }
    }

    private companion object {
        const val REFRESH_MARGIN_MILLIS = 300_000L
        const val REFUSAL_WINDOW_MILLIS = 20_000L
        const val FRESH_TOKEN_MILLIS = 60_000L
    }
}
