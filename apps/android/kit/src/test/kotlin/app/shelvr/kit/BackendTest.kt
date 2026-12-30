package app.shelvr.kit

import app.shelvr.kit.auth.AuthSession
import app.shelvr.kit.auth.AuthSessionException
import app.shelvr.kit.auth.AuthTokens
import app.shelvr.kit.auth.FakeTransport
import app.shelvr.kit.auth.MemoryStore
import app.shelvr.kit.auth.MemoryVault
import app.shelvr.kit.auth.OAuthFlow
import app.shelvr.kit.auth.OAuthOutcome
import app.shelvr.kit.auth.SignInCredential
import app.shelvr.kit.auth.SignInResponse
import app.shelvr.kit.auth.TestClock
import app.shelvr.kit.auth.confined
import app.shelvr.kit.auth.jwt
import app.shelvr.kit.auth.respond
import app.shelvr.kit.auth.tokens
import app.shelvr.kit.pro.BillingAccount
import app.shelvr.kit.pro.BillingConfirmation
import java.net.URI
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class BackendTest {
    private val clock = TestClock()
    private val vault = MemoryVault()

    private class FakeConnection(private val session: AuthSession) : ConvexConnection {
        override val authenticated = MutableStateFlow(false)
        var logins = 0
        var logouts = 0
        var failLogin = false
        var logoutGate: CompletableDeferred<Unit>? = null
        var loginGate: CompletableDeferred<Unit>? = null
        var failLogout = false
        var failAfterGate = false
        var loginIgnoresCancel = false

        override suspend fun login(): Result<String> {
            logins++
            if (failLogin) return Result.failure(java.io.IOException("offline"))
            val token = runCatching { session.validToken() }.getOrNull()
                ?: return Result.failure(AuthSessionException.NotSignedIn())
            loginGate?.let { gate -> if (loginIgnoresCancel) withContext(NonCancellable) { gate.await() } else gate.await() }
            if (failAfterGate) return Result.failure(java.io.IOException("offline"))
            authenticated.value = true
            return Result.success(token)
        }

        override suspend fun logout() {
            logouts++
            logoutGate?.await()
            if (failLogout) throw java.io.IOException("logout failed")
            authenticated.value = false
        }
    }

    private fun TestScope.backend(
        transport: FakeTransport,
        environment: AppEnvironment = AppEnvironment(AppEnvironment.Variant.DEVELOPMENT, URI("https://amicable-antelope-639.convex.cloud")),
    ): Triple<Backend, FakeConnection, AuthSession> {
        val session = AuthSession(transport, vault, null, { clock.now }, backgroundScope, confined)
        val connection = FakeConnection(session)
        val oauth = OAuthFlow(session, environment.oauthRedirect, MemoryStore(), { clock.now }, confined = confined)
        val backend = Backend(environment, session, oauth, connection, backgroundScope, confined)
        runCurrent()
        return Triple(backend, connection, session)
    }

    @Test
    fun startsSignedOutWithNoStoredSession() = runTest {
        val (backend, connection) = backend(FakeTransport())
        backend.start()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertEquals(0, connection.logins)
    }

    @Test
    fun restoresAStoredSessionAndConnects() = runTest {
        vault.tokens = tokens("a")
        val (backend) = backend(FakeTransport(respond(tokens("b"))))
        backend.start()
        assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
    }

    @Test
    fun aSessionThatCannotBeReadAtLaunchIsOfflineNotSignedOutAndRestoresOnTheNextStart() = runTest {
        vault.tokens = tokens("a")
        vault.canRead = false
        val (backend, connection) = backend(FakeTransport(respond(tokens("b"))))
        backend.start()
        assertEquals(Backend.State.Offline, backend.state.value)
        assertEquals(0, connection.logins)
        assertEquals(tokens("a"), vault.tokens)

        vault.canRead = true
        backend.start()
        assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
    }

    @Test
    fun signingOutFromAnUnreadableSessionForgetsItAndEndsSignedOut() = runTest {
        vault.tokens = tokens("a")
        vault.canRead = false
        val (backend) = backend(FakeTransport())
        backend.start()
        backend.signOut()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertNull(vault.tokens)
    }

    @Test
    fun signingOutDuringAStalledRetryDropsTheRetriesWaitingBehindIt() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection) = backend(FakeTransport(respond(tokens("b"))))
        connection.failLogin = true
        backend.start()
        assertEquals(Backend.State.Offline, backend.state.value)
        connection.failLogin = false
        connection.loginGate = CompletableDeferred()
        repeat(3) { launch { backend.start() } }
        runCurrent()
        backend.signOut()
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertNull(vault.tokens)
        assertEquals(2, connection.logins)
        backend.start()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertEquals(2, connection.logins)
    }

    @Test
    fun aStoredSessionThatCannotConnectIsOfflineAndRetriesOnTheNextStart() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection) = backend(FakeTransport(respond(tokens("b"))))
        connection.failLogin = true
        backend.start()
        assertEquals(Backend.State.Offline, backend.state.value)
        connection.failLogin = false
        backend.start()
        assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
    }

    @Test
    fun aDroppedConnectionWithTheSessionStillStoredIsOfflineNotSignedOut() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection) = backend(FakeTransport(respond(tokens("b"))))
        backend.start()
        assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
        connection.authenticated.value = false
        runCurrent()
        assertEquals(Backend.State.Offline, backend.state.value)
        assertEquals(tokens("b"), vault.tokens)
        backend.start()
        assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
    }

    @Test
    fun aDroppedConnectionAfterTheSessionIsForgottenIsSignedOut() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection, session) = backend(FakeTransport(respond(tokens("b")), respond(null)))
        backend.start()
        assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
        clock.advance(2 * 3_600 * 1000L)
        assertNull(session.validToken())
        connection.authenticated.value = false
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
    }

    @Test
    fun anonymousSignInConnects() = runTest {
        val (backend) = backend(FakeTransport(respond(tokens("a"))))
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        assertEquals(Backend.State.SignedIn("usera"), backend.state.value)
    }

    @Test
    fun releaseRefusesAnonymousSignIn() = runTest {
        val transport = FakeTransport(respond(tokens("a")))
        val (backend) = backend(transport, AppEnvironment(AppEnvironment.Variant.PRODUCTION, AppEnvironment.PRODUCTION_CONVEX_URL))
        backend.start()
        try {
            backend.signIn(SignInCredential.Anonymous)
            fail()
        } catch (_: AuthSessionException.SignInRefused) {
        }
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertEquals(0, transport.requests.size)
    }

    @Test
    fun signInIsRefusedWhileSignedIn() = runTest {
        val (backend) = backend(FakeTransport(respond(tokens("a"))))
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        try {
            backend.signIn(SignInCredential.Anonymous)
            fail()
        } catch (_: AuthSessionException.SignInRefused) {
        }
    }

    @Test
    fun anOAuthCallbackWhileSignedInDoesNotReplaceTheAccount() = runTest {
        val transport = FakeTransport(
            FakeTransport.Reply.Respond(SignInResponse(redirect = "https://accounts.example", verifier = "v")),
            respond(tokens("a")),
        )
        val (backend) = backend(transport)
        backend.start()
        backend.startOAuth("google")
        backend.signIn(SignInCredential.Anonymous)
        val outcome = backend.completeOAuth("shelvr-preview://auth/callback?code=c")
        assertEquals(true, outcome is OAuthOutcome.Failed)
        assertEquals(Backend.State.SignedIn("usera"), backend.state.value)
        assertEquals(2, transport.requests.size)
    }

    @Test
    fun aCallbackThatColdStartsTheAppSignsIn() = runTest {
        val transport = FakeTransport(
            FakeTransport.Reply.Respond(SignInResponse(redirect = "https://accounts.example", verifier = "v")),
            respond(tokens("a")),
        )
        val pending = MemoryStore()
        val environment = AppEnvironment(AppEnvironment.Variant.DEVELOPMENT, URI("https://amicable-antelope-639.convex.cloud"))
        val first = AuthSession(transport, vault, null, { clock.now }, backgroundScope, confined)
        OAuthFlow(first, environment.oauthRedirect, pending, { clock.now }, confined = confined).start("google")

        val session = AuthSession(transport, vault, null, { clock.now }, backgroundScope, confined)
        val oauth = OAuthFlow(session, environment.oauthRedirect, pending, { clock.now }, confined = confined)
        val backend = Backend(environment, session, oauth, FakeConnection(session), backgroundScope, confined)
        assertEquals(Backend.State.Starting, backend.state.value)
        assertEquals(OAuthOutcome.SignedIn, backend.completeOAuth("shelvr-preview://auth/callback?code=c"))
        assertEquals(Backend.State.SignedIn("usera"), backend.state.value)
    }

    @Test
    fun theBrowserClosingWithoutACallbackCancels() = runTest {
        val transport = FakeTransport(FakeTransport.Reply.Respond(SignInResponse(redirect = "https://accounts.example", verifier = "v")))
        val (backend) = backend(transport)
        backend.start()
        backend.startOAuth("google")
        assertEquals(true, backend.browserClosed())
        assertEquals(OAuthOutcome.NoPendingSignIn, backend.completeOAuth("shelvr-preview://auth/callback?code=c"))
        assertEquals(Backend.State.SignedOut, backend.state.value)
    }

    @Test
    fun signOutDisconnectsAndForgetsTheAccount() = runTest {
        val (backend, connection) = backend(FakeTransport(respond(tokens("a"))))
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        backend.signOut()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertNull(vault.tokens)
        assertEquals(1, connection.logouts)
    }

    @Test
    fun localSignOutListenersRunBeforeTheServerLogoutFinishes() = runTest {
        val (backend, connection) = backend(FakeTransport(respond(tokens("a"))))
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        val seen = mutableListOf<Pair<Backend.State, AuthTokens?>>()
        val departing = mutableListOf<String?>()
        backend.onLocalSignOut {
            seen += backend.state.value to vault.tokens
            departing += it
        }
        val gate = CompletableDeferred<Unit>()
        connection.logoutGate = gate
        launch { backend.signOut() }
        runCurrent()
        assertTrue(backend.state.value is Backend.State.SignedIn)
        assertEquals(1, seen.size)
        assertNull(seen.single().second)
        assertEquals(tokens("a").token, departing.single())
        gate.complete(Unit)
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertEquals(1, seen.size)
    }

    @Test
    fun aSignOutThatHasNotPublishedYetAlreadyRefusesWorkForTheAccount() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection) = backend(FakeTransport(respond(tokens("b"))))
        backend.start()
        assertEquals("userb", backend.withAccount { it })
        val logout = CompletableDeferred<Unit>()
        connection.logoutGate = logout
        val signingOut = launch { backend.signOut() }
        try {
            runCurrent()
            assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
            assertNull(backend.withAccount { it })
            assertNull(backend.currentSession)
        } finally {
            logout.complete(Unit)
            signingOut.join()
        }
        assertEquals(Backend.State.SignedOut, backend.state.value)
    }

    @Test
    fun aPurchaseConfirmedDuringAPendingSignOutDoesNotResume() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection) = backend(FakeTransport(respond(tokens("b"))))
        backend.start()
        val live = { backend.currentSession?.let { BillingAccount(it.number, it.userId) } }
        val account = checkNotNull(live())
        val confirmation = BillingConfirmation()
        val synced = CompletableDeferred<Boolean>()
        var resumed = 0
        val run = checkNotNull(confirmation.sync(account, live, { synced.await() }, { resumed += 1 }))
        val confirming = launch { run() }
        runCurrent()
        val logout = CompletableDeferred<Unit>()
        connection.logoutGate = logout
        val signingOut = launch { backend.signOut() }
        try {
            runCurrent()
            assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
            synced.complete(true)
            confirming.join()
            assertEquals(0, resumed)
            assertEquals(BillingConfirmation.State.IDLE, confirmation.state.value)
        } finally {
            logout.complete(Unit)
            signingOut.join()
        }
    }

    @Test
    fun workForTheAccountFinishesBeforeASignOutCanStart() = runTest {
        vault.tokens = tokens("a")
        val (backend) = backend(FakeTransport(respond(tokens("b"))))
        backend.start()
        val order = mutableListOf<String>()
        val delivering = async { backend.withAccount { order += "delivered" } }
        val signingOut = launch {
            backend.signOut()
            order += "signed out"
        }
        delivering.await()
        signingOut.join()
        assertEquals(listOf("delivered", "signed out"), order)
        assertNull(backend.withAccount { it })
    }

    @Test
    fun aFailedDisconnectStillEndsSignedOut() = runTest {
        val transport = FakeTransport(respond(tokens("a")))
        val (backend, connection) = backend(transport)
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        connection.failLogout = true
        backend.signOut()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertNull(vault.tokens)
        assertEquals(listOf(tokens("a").token), transport.signOuts)
    }

    @Test
    fun aCancelledSignOutStillEndsSignedOut() = runTest {
        val (backend, connection) = backend(FakeTransport(respond(tokens("a"))))
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        val gate = CompletableDeferred<Unit>()
        connection.logoutGate = gate
        val signingOut = launch { backend.signOut() }
        runCurrent()
        assertEquals(1, connection.logouts)
        signingOut.cancel()
        runCurrent()
        gate.complete(Unit)
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertNull(vault.tokens)
    }

    @Test
    fun signingOutAgainWorksWhileTheLastServerSignOutIsStillOpen() = runTest {
        val transport = FakeTransport(respond(tokens("a")), respond(tokens("b")))
        val (backend) = backend(transport)
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        transport.signOutGate = CompletableDeferred()
        launch { backend.signOut() }
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        backend.signIn(SignInCredential.Anonymous)
        launch { backend.signOut() }
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertNull(vault.tokens)
        transport.signOutGate?.complete(Unit)
    }

    @Test
    fun anEarlierSignOutFinishingDoesNotEndTheOneInProgress() = runTest {
        val transport = FakeTransport(respond(tokens("a")), respond(tokens("b")))
        val (backend, connection) = backend(transport)
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        val firstServerSignOut = CompletableDeferred<Unit>()
        transport.signOutGate = firstServerSignOut
        launch { backend.signOut() }
        runCurrent()
        backend.signIn(SignInCredential.Anonymous)
        val secondLogout = CompletableDeferred<Unit>()
        connection.logoutGate = secondLogout
        launch { backend.signOut() }
        runCurrent()
        firstServerSignOut.complete(Unit)
        runCurrent()
        launch { backend.signOut() }
        runCurrent()
        val logoutsWhileTheSecondRan = connection.logouts
        secondLogout.complete(Unit)
        runCurrent()
        assertEquals(2, logoutsWhileTheSecondRan)
        assertEquals(Backend.State.SignedOut, backend.state.value)
    }

    @Test
    fun aStartDuringSignInWaitsInsteadOfLoggingInAgain() = runTest {
        val (backend, connection) = backend(FakeTransport(respond(tokens("a"))))
        backend.start()
        val gate = CompletableDeferred<Unit>()
        connection.loginGate = gate
        launch { backend.signIn(SignInCredential.Anonymous) }
        runCurrent()
        launch { backend.start() }
        runCurrent()
        gate.complete(Unit)
        runCurrent()
        assertEquals(1, connection.logins)
        assertEquals(Backend.State.SignedIn("usera"), backend.state.value)
    }

    @Test
    fun aLoginThatFinishesAfterSignOutLeavesTheAppSignedOut() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection) = backend(FakeTransport(respond(tokens("b"))))
        connection.failLogin = true
        backend.start()
        assertEquals(Backend.State.Offline, backend.state.value)
        connection.failLogin = false
        val gate = CompletableDeferred<Unit>()
        connection.loginGate = gate
        launch { backend.start() }
        runCurrent()
        backend.signOut()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertNull(vault.tokens)
        gate.complete(Unit)
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertFalse(connection.authenticated.value)
    }

    @Test
    fun aLoginWhoseTokenNamesNoAccountIsLoggedOutAfterSignOut() = runTest {
        vault.tokens = AuthTokens(jwt("a", sub = "|session"), "refresh-a")
        val (backend, connection) = backend(FakeTransport())
        backend.start()
        assertEquals(Backend.State.Offline, backend.state.value)
        val gate = CompletableDeferred<Unit>()
        connection.loginGate = gate
        launch { backend.start() }
        runCurrent()
        backend.signOut()
        gate.complete(Unit)
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
        assertFalse(connection.authenticated.value)
    }

    @Test
    fun aStartDuringAnOfflineSignOutWaitsForItToFinish() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection) = backend(FakeTransport())
        connection.failLogin = true
        backend.start()
        assertEquals(Backend.State.Offline, backend.state.value)
        val gate = CompletableDeferred<Unit>()
        connection.logoutGate = gate
        launch { backend.signOut() }
        runCurrent()
        backend.start()
        assertEquals(Backend.State.Offline, backend.state.value)
        gate.complete(Unit)
        runCurrent()
        assertEquals(Backend.State.SignedOut, backend.state.value)
    }

    @Test
    fun aTokenThatNamesNoAccountDoesNotSignIn() = runTest {
        val (backend) = backend(FakeTransport(respond(AuthTokens(jwt("a", sub = "|session"), "refresh-a"))))
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        assertEquals(Backend.State.Offline, backend.state.value)
    }

    @Test
    fun reconnectingTheSameAccountStartsANewSession() = runTest {
        val (backend, connection) = backend(FakeTransport(respond(tokens("a")), respond(tokens("b"))))
        backend.start()
        backend.signIn(SignInCredential.Anonymous)
        runCurrent()
        val first = backend.sessions.value
        val before = backend.currentSession
        connection.authenticated.value = false
        runCurrent()
        assertNull(backend.currentSession)
        backend.start()
        assertEquals(Backend.State.SignedIn("usera"), backend.state.value)
        assertEquals(first + 1, backend.sessions.value)
        assertEquals(Backend.Session("usera", first + 1), backend.currentSession)
        assertNotEquals(before, backend.currentSession)
    }

    @Test
    fun aReconnectEndingDuringSignOutCannotSignOutTheNextAccount() = runTest {
        reconnectEndsDuringSignOut(loginIgnoresCancel = false)
    }

    @Test
    fun aReconnectThatIgnoresCancellationCannotSignOutTheNextAccount() = runTest {
        reconnectEndsDuringSignOut(loginIgnoresCancel = true)
    }

    @Test
    fun aSignInQueuedBehindAReconnectCannotReplaceTheRestoredAccount() = runTest {
        vault.tokens = tokens("a")
        val (backend, connection, session) = backend(FakeTransport(respond(tokens("b")), respond(tokens("c"))))
        backend.start()
        assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
        connection.authenticated.value = false
        runCurrent()
        assertEquals(Backend.State.Offline, backend.state.value)
        val login = CompletableDeferred<Unit>()
        connection.loginGate = login
        launch { backend.start() }
        runCurrent()
        val signIn = async { runCatching { backend.signIn(SignInCredential.Anonymous) } }
        runCurrent()
        login.complete(Unit)
        runCurrent()
        assertTrue(signIn.await().exceptionOrNull() is AuthSessionException.SignInRefused)
        assertEquals(Backend.State.SignedIn("userb"), backend.state.value)
        assertTrue(session.isSignedIn)
    }

    private suspend fun TestScope.reconnectEndsDuringSignOut(loginIgnoresCancel: Boolean) {
        vault.tokens = tokens("a")
        val (backend, connection, session) = backend(FakeTransport(respond(tokens("b")), respond(tokens("c"))))
        connection.failLogin = true
        backend.start()
        assertEquals(Backend.State.Offline, backend.state.value)
        connection.failLogin = false
        val login = CompletableDeferred<Unit>()
        connection.loginGate = login
        connection.failAfterGate = true
        connection.loginIgnoresCancel = loginIgnoresCancel
        launch { backend.start() }
        runCurrent()
        val logout = CompletableDeferred<Unit>()
        connection.logoutGate = logout
        launch { backend.signOut() }
        runCurrent()
        login.complete(Unit)
        runCurrent()
        connection.loginGate = null
        connection.failAfterGate = false
        val signIn = async { runCatching { backend.signIn(SignInCredential.Anonymous) } }
        runCurrent()
        logout.complete(Unit)
        runCurrent()
        signIn.await()
        assertEquals(session.isSignedIn, backend.state.value is Backend.State.SignedIn)
        if (!session.isSignedIn) backend.signIn(SignInCredential.Anonymous)
        runCurrent()
        assertEquals(Backend.State.SignedIn("userc"), backend.state.value)
        assertTrue(session.isSignedIn)
        assertTrue(connection.authenticated.value)
    }
}
