package app.shelvr.save

import android.content.Context
import app.shelvr.kit.ConvexConnection
import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.AuthSessionException
import dev.convex.android.AuthProvider
import dev.convex.android.AuthState
import dev.convex.android.ConvexClientWithAuth
import dev.convex.android.MobileConvexClient
import dev.convex.android.MobileConvexClientInterface
import dev.convex.android.NoPointer
import dev.convex.android.QuerySubscriber
import dev.convex.android.SubscriptionHandle
import dev.convex.android.WebSocketStateSubscriber
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.mapNotNull

class SessionAuthProvider(private val session: AuthSession) : AuthProvider<String> {
    override suspend fun login(context: Context, onIdToken: (String?) -> Unit): Result<String> =
        token(reconnecting = false, onIdToken)

    override suspend fun loginFromCache(onIdToken: (String?) -> Unit): Result<String> =
        token(reconnecting = true, onIdToken)

    private suspend fun token(reconnecting: Boolean, onIdToken: (String?) -> Unit): Result<String> {
        val token = try {
            session.validToken(reconnecting)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            return Result.failure(error)
        }
        if (token == null) {
            onIdToken(null)
            return Result.failure(AuthSessionException.NotSignedIn())
        }
        return Result.success(token)
    }

    override suspend fun logout(context: Context): Result<Void?> = Result.success(null)

    override fun extractIdToken(authResult: String): String = authResult
}

fun convexClient(
    url: String,
    auth: AuthProvider<String>,
    connect: (String, String, WebSocketStateSubscriber?) -> MobileConvexClientInterface = ::MobileConvexClient,
): ConvexClientWithAuth<String> = ConvexClientWithAuth(
    url,
    auth,
    ffiClientFactory = { deployment, id, states -> SubscribeFailuresAsResults(connect(deployment, id, states)) },
)

private class SubscribeFailuresAsResults(private val client: MobileConvexClientInterface) : MobileConvexClientInterface by client {
    override suspend fun subscribe(name: String, args: Map<String, String>, subscriber: QuerySubscriber): SubscriptionHandle =
        try {
            client.subscribe(name, args, subscriber)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            subscriber.onError(error.message.orEmpty(), null)
            object : SubscriptionHandle(NoPointer) {
                override fun cancel() = Unit
            }
        }
}

class AndroidConvexConnection(
    private val client: ConvexClientWithAuth<String>,
    private val context: Context,
) : ConvexConnection {
    override val authenticated: Flow<Boolean> = client.authState.mapNotNull {
        when (it) {
            is AuthState.Authenticated -> true
            is AuthState.Unauthenticated -> false
            is AuthState.AuthLoading -> null
        }
    }

    override suspend fun login(): Result<String> = client.login(context)

    override suspend fun logout() {
        client.logout(context)
    }
}
