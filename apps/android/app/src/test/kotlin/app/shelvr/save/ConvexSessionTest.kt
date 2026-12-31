package app.shelvr.save

import android.content.Context
import app.shelvr.save.library.LibraryRepository
import dev.convex.android.AuthProvider
import dev.convex.android.ClientException
import dev.convex.android.MobileConvexClientInterface
import dev.convex.android.QuerySubscriber
import dev.convex.android.SubscriptionHandle
import dev.convex.android.testing.FakeFfiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ConvexSessionTest {
    @Test
    fun aSubscriptionTheClientThrowsOnFailsAndCanBeRetried() = runTest {
        val connection = ThrowingOnce(ClientException.InternalException("channel closed"))
        val library = LibraryRepository(convexClient("https://example.convex.cloud", NoAuth) { _, _, _ -> connection })

        assertTrue(library.search("ramen").first().isFailure)
        assertEquals(emptyList<Any>(), library.search("ramen").first().getOrThrow())
        assertEquals(2, connection.subscribes)
    }

    @Test
    fun aCancelledSubscriptionIsNotReportedAsAFailure() = runTest {
        val cancelled = CancellationException("cancelled")
        val library = LibraryRepository(convexClient("https://example.convex.cloud", NoAuth) { _, _, _ -> ThrowingOnce(cancelled) })

        val thrown = runCatching { library.search("ramen").toList() }.exceptionOrNull()

        assertTrue(thrown is CancellationException)
    }
}

private class ThrowingOnce(private val error: Exception, private val client: FakeFfiClient = FakeFfiClient()) : MobileConvexClientInterface by client {
    var subscribes = 0

    override suspend fun subscribe(name: String, args: Map<String, String>, subscriber: QuerySubscriber): SubscriptionHandle {
        if (++subscribes == 1) throw error
        return client.subscribe(name, args, subscriber).also { subscriber.onUpdate("[]") }
    }
}

private object NoAuth : AuthProvider<String> {
    override suspend fun login(context: Context, onIdToken: (String?) -> Unit): Result<String> = error("unused")

    override suspend fun logout(context: Context): Result<Void?> = error("unused")

    override fun extractIdToken(authResult: String): String = authResult
}
