package app.shelvr.kit.auth

import java.net.URI
import kotlinx.serialization.Serializable

sealed interface OAuthOutcome {
    data object SignedIn : OAuthOutcome

    data object NotOurs : OAuthOutcome

    data object NoPendingSignIn : OAuthOutcome

    data object Stale : OAuthOutcome

    data object Denied : OAuthOutcome

    data class Failed(val cause: Exception) : OAuthOutcome
}

class OAuthFlow(
    private val session: AuthSession,
    private val redirect: String,
    private val store: SecretStore,
    private val now: () -> Long = System::currentTimeMillis,
    private val maxAgeMillis: Long = MAX_AGE_MILLIS,
) {
    @Serializable
    private data class Pending(val provider: String, val verifier: String, val startedAt: Long)

    private val lock = Any()
    private val expected = URI(redirect)

    val hasPendingSignIn: Boolean get() = synchronized(lock) { pending() != null }

    suspend fun start(provider: String): String {
        val start = session.startOAuth(provider, redirect)
        val pending = Pending(provider, start.verifier, now())
        val stored = synchronized(lock) { store.write(authJson.encodeToString(Pending.serializer(), pending)) }
        if (!stored) throw AuthSessionException.SessionStorageUnavailable()
        return start.url
    }

    fun isCallback(uri: String): Boolean {
        val parsed = runCatching { URI(uri) }.getOrNull() ?: return false
        return parsed.scheme.equals(expected.scheme, ignoreCase = true) &&
            parsed.host.equals(expected.host, ignoreCase = true) &&
            parsed.path == expected.path
    }

    suspend fun complete(callback: String, signIn: suspend (SignInCredential) -> Unit): OAuthOutcome {
        if (!isCallback(callback)) return OAuthOutcome.NotOurs
        val pending = synchronized(lock) { pending().also { store.write(null) } } ?: return OAuthOutcome.NoPendingSignIn
        val age = now() - pending.startedAt
        if (age < 0 || age > maxAgeMillis) return OAuthOutcome.Stale
        val code = queryParameter(callback, "code") ?: return OAuthOutcome.Denied
        return try {
            signIn(SignInCredential.OAuthCode(pending.provider, code, pending.verifier))
            OAuthOutcome.SignedIn
        } catch (error: kotlinx.coroutines.CancellationException) {
            throw error
        } catch (error: Exception) {
            OAuthOutcome.Failed(error)
        }
    }

    fun cancel(): Boolean = synchronized(lock) {
        val had = pending() != null
        store.write(null)
        had
    }

    private fun pending(): Pending? =
        store.read()?.let { runCatching { authJson.decodeFromString(Pending.serializer(), it) }.getOrNull() }

    private fun queryParameter(uri: String, name: String): String? =
        URI(uri).rawQuery?.split("&")?.firstNotNullOfOrNull { pair ->
            val key = pair.substringBefore("=")
            if (key == name) java.net.URLDecoder.decode(pair.substringAfter("=", ""), Charsets.UTF_8).ifEmpty { null } else null
        }

    companion object {
        const val MAX_AGE_MILLIS = 10 * 60 * 1000L
    }
}
