package app.shelvr.save

import android.content.Context
import app.shelvr.kit.ConvexConnection
import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.AuthSessionException
import dev.convex.android.AuthProvider
import dev.convex.android.AuthState
import dev.convex.android.ConvexClientWithAuth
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
