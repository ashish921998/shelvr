package app.shelvr.kit.auth

import java.io.IOException
import java.util.Base64
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.withContext

val TestScope.confined: CoroutineContext get() = StandardTestDispatcher(testScheduler)

class TestClock(var now: Long = 1_000_000L) {
    fun advance(millis: Long) {
        now += millis
    }
}

fun jwt(name: String, iatSeconds: Long = 1_000L, lifetimeSeconds: Long = 3_600L, sub: String = "user$name|session$name"): String {
    val encoder = Base64.getUrlEncoder().withoutPadding()
    val header = encoder.encodeToString("""{"alg":"RS256"}""".toByteArray())
    val payload = encoder.encodeToString(
        """{"sub":"$sub","iat":$iatSeconds,"exp":${iatSeconds + lifetimeSeconds}}""".toByteArray(),
    )
    return "$header.$payload.signature-$name"
}

fun tokens(name: String) = AuthTokens(jwt(name), "refresh-$name")

class MemoryStore(var value: String? = null, var canWrite: Boolean = true, var canDecrypt: Boolean = true) : SecretStore {
    override fun read(): String? = if (canDecrypt) value else null

    override fun readStrict(): String? = if (canDecrypt) value else throw IOException("undecryptable")

    override fun write(value: String?): Boolean {
        if (!canWrite) return false
        this.value = value
        return true
    }
}

class MemoryVault(var tokens: AuthTokens? = null, var canDelete: Boolean = true, var canRead: Boolean = true) : TokenVault {
    override fun read(): AuthTokens? = if (canRead) tokens else null

    override fun readStrict(): AuthTokens? = if (canRead) tokens else throw IOException("undecryptable")

    override fun write(tokens: AuthTokens?): Boolean {
        if (tokens == null && !canDelete) return false
        this.tokens = tokens
        return true
    }
}

class FakeTransport(vararg replies: Reply) : AuthTransport {
    sealed interface Reply {
        data class Respond(val response: SignInResponse) : Reply

        data object Fail : Reply

        data class Wait(val gate: CompletableDeferred<SignInResponse>, val ignoresCancellation: Boolean = false) : Reply
    }

    private val queue = ArrayDeque(replies.toList())
    val requests = mutableListOf<SignInRequest>()
    val signOuts = mutableListOf<String>()
    var failSignOut = false
    var signOutGate: CompletableDeferred<Unit>? = null

    fun enqueue(reply: Reply) {
        queue.addLast(reply)
    }

    override suspend fun signIn(request: SignInRequest): SignInResponse {
        requests += request
        return when (val reply = queue.removeFirstOrNull() ?: Reply.Fail) {
            is Reply.Respond -> reply.response
            Reply.Fail -> throw IOException("offline")
            is Reply.Wait -> if (reply.ignoresCancellation) withContext(NonCancellable) { reply.gate.await() } else reply.gate.await()
        }
    }

    override suspend fun signOut(token: String) {
        signOuts += token
        signOutGate?.await()
        if (failSignOut) throw IOException("offline")
    }
}

fun respond(tokens: AuthTokens?) = FakeTransport.Reply.Respond(SignInResponse(tokens = tokens))
