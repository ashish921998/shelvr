package app.shelvr.kit.auth

import java.io.File
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

@OptIn(ExperimentalCoroutinesApi::class)
class AuthSessionTest {
    private val clock = TestClock()
    private val vault = MemoryVault()

    private fun TestScope.session(
        transport: FakeTransport,
        marker: SignOutMarker? = null,
        scope: CoroutineScope = backgroundScope,
    ) = AuthSession(transport, vault, marker, { clock.now }, scope, confined)

    @get:Rule val temporary = TemporaryFolder()

    private fun marker(): SignOutMarker = SignOutMarker(File(temporary.newFolder(), "pending-sign-out"))

    @Test
    fun aMarkerThatCannotBeRecordedStillSignsOutLocally() = runTest {
        val directory = temporary.newFolder()
        val marker = SignOutMarker(File(directory, "pending-sign-out"))
        val transport = FakeTransport(respond(tokens("a")))
        val auth = session(transport, marker)
        auth.signIn(SignInCredential.Anonymous)
        directory.delete()
        directory.writeText("")
        var signedOutLocally = false
        auth.signOut { signedOutLocally = true }
        assertTrue(signedOutLocally)
        assertFalse(auth.isSignedIn)
        assertNull(vault.tokens)
    }

    @Test
    fun aRefreshThatCouldNotBeSavedIsSavedOnTheNextRequest() = runTest {
        val store = MemoryStore()
        val vault = SecretTokenVault(store)
        vault.write(tokens("a"))
        val transport = FakeTransport(respond(tokens("b")))
        val auth = AuthSession(transport, vault, null, { clock.now }, backgroundScope, confined)
        auth.restore()
        store.canWrite = false
        assertEquals(tokens("b").token, auth.validToken())
        assertEquals(tokens("a"), vault.read())
        store.canWrite = true
        assertEquals(tokens("b").token, auth.validToken())
        assertEquals(tokens("b"), vault.read())
        assertEquals(1, transport.requests.size)
    }

    @Test
    fun signInStoresTokensAndServesThemWithoutRefreshing() = runTest {
        val transport = FakeTransport(respond(tokens("a")))
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        assertEquals(tokens("a"), vault.tokens)
        assertEquals(tokens("a").token, auth.validToken())
        assertEquals(listOf(SignInRequest(provider = "anonymous")), transport.requests)
    }

    @Test
    fun codeExchangeSendsTheProviderCodeAndVerifier() = runTest {
        val transport = FakeTransport(respond(tokens("a")))
        val auth = session(transport)
        auth.signIn(SignInCredential.OAuthCode("google", "c", "v"))
        assertEquals(
            listOf(SignInRequest(provider = "google", params = mapOf("code" to "c"), verifier = "v")),
            transport.requests,
        )
        assertTrue(auth.isSignedIn)
        assertEquals("usera", auth.cachedAccountId)
    }

    @Test
    fun startOAuthReturnsTheProviderPageAndVerifier() = runTest {
        val transport = FakeTransport(
            FakeTransport.Reply.Respond(SignInResponse(redirect = "https://accounts.example/auth", verifier = "v1")),
        )
        val start = session(transport).startOAuth("google", "shelvr-preview://auth/callback")
        assertEquals(OAuthStart("https://accounts.example/auth", "v1"), start)
        assertEquals(
            SignInRequest(provider = "google", params = mapOf("redirectTo" to "shelvr-preview://auth/callback")),
            transport.requests.single(),
        )
    }

    @Test
    fun startOAuthWithoutAVerifierFails() = runTest {
        val transport = FakeTransport(FakeTransport.Reply.Respond(SignInResponse(redirect = "https://accounts.example")))
        try {
            session(transport).startOAuth("google", "shelvr://auth/callback")
            fail()
        } catch (_: AuthSessionException.MissingRedirect) {
        }
    }

    @Test
    fun refusedSignInStoresNothing() = runTest {
        val auth = session(FakeTransport(respond(null)))
        try {
            auth.signIn(SignInCredential.Anonymous)
            fail()
        } catch (_: AuthSessionException.SignInRefused) {
        }
        assertNull(vault.tokens)
        assertFalse(auth.isSignedIn)
    }

    @Test
    fun cancelledSignInStoresNothingEvenWhenTheServerAnswers() = runTest {
        val gate = CompletableDeferred<SignInResponse>()
        val auth = session(FakeTransport(FakeTransport.Reply.Wait(gate, ignoresCancellation = true)))
        val job = launch { auth.signIn(SignInCredential.Anonymous) }
        runCurrent()
        job.cancel()
        gate.complete(SignInResponse(tokens = tokens("a")))
        job.join()
        assertNull(vault.tokens)
        assertFalse(auth.isSignedIn)
    }

    @Test
    fun refreshesOnceTheTokenNearsTheEndOfItsLifetime() = runTest {
        val transport = FakeTransport(respond(tokens("a")), respond(tokens("b")))
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        clock.advance((3_600 - 299) * 1000L)
        assertEquals(tokens("b").token, auth.validToken())
        assertEquals(SignInRequest(refreshToken = "refresh-a"), transport.requests.last())
        assertEquals(tokens("b"), vault.tokens)
    }

    @Test
    fun keepsTheTokenWhileMoreThanFiveMinutesRemain() = runTest {
        val transport = FakeTransport(respond(tokens("a")))
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        clock.advance((3_600 - 301) * 1000L)
        assertEquals(tokens("a").token, auth.validToken())
        assertEquals(1, transport.requests.size)
    }

    @Test
    fun storedTokensAreRefreshedBeforeFirstUseAfterProcessDeath() = runTest {
        vault.tokens = tokens("a")
        val transport = FakeTransport(respond(tokens("b")))
        val auth = session(transport)
        auth.restore()
        assertTrue(auth.isSignedIn)
        assertEquals(tokens("b").token, auth.validToken())
        assertEquals(tokens("b"), vault.tokens)
    }

    @Test
    fun concurrentCallersShareOneRefresh() = runTest {
        vault.tokens = tokens("a")
        val gate = CompletableDeferred<SignInResponse>()
        val transport = FakeTransport(FakeTransport.Reply.Wait(gate))
        val auth = session(transport)
        auth.restore()
        val first = async { auth.validToken() }
        val second = async { auth.validToken() }
        runCurrent()
        gate.complete(SignInResponse(tokens = tokens("b")))
        assertEquals(listOf(tokens("b").token, tokens("b").token), listOf(first.await(), second.await()))
        assertEquals(1, transport.requests.size)
    }

    @Test
    fun aCancelledCallerDoesNotCancelTheSharedRefresh() = runTest {
        vault.tokens = tokens("a")
        val gate = CompletableDeferred<SignInResponse>()
        val transport = FakeTransport(FakeTransport.Reply.Wait(gate))
        val auth = session(transport)
        auth.restore()
        val first = async { auth.validToken() }
        val second = async { auth.validToken() }
        runCurrent()
        first.cancel()
        gate.complete(SignInResponse(tokens = tokens("b")))
        assertEquals(tokens("b").token, second.await())
        assertEquals(tokens("b"), vault.tokens)
    }

    @Test
    fun aCallerAfterACancelledOneJoinsTheRefreshStillInFlight() = runTest {
        vault.tokens = tokens("a")
        val gate = CompletableDeferred<SignInResponse>()
        val transport = FakeTransport(FakeTransport.Reply.Wait(gate))
        val auth = session(transport)
        auth.restore()
        val first = async { auth.validToken() }
        runCurrent()
        first.cancel()
        runCurrent()
        val second = async { auth.validToken() }
        runCurrent()
        gate.complete(SignInResponse(tokens = tokens("b")))
        assertEquals(tokens("b").token, second.await())
        assertEquals(listOf(SignInRequest(refreshToken = "refresh-a")), transport.requests)
    }

    @Test
    fun signingOutDuringARefreshKeepsEveryCallerSignedOut() = runTest {
        vault.tokens = tokens("a")
        val gate = CompletableDeferred<SignInResponse>()
        val transport = FakeTransport(FakeTransport.Reply.Wait(gate))
        val auth = session(transport)
        auth.restore()
        val first = async { runCatching { auth.validToken() }.getOrNull() }
        runCurrent()
        val second = async { runCatching { auth.validToken() }.getOrNull() }
        runCurrent()
        auth.signOut()
        gate.complete(SignInResponse(tokens = tokens("b")))
        assertEquals(listOf<String?>(null, null), listOf(first.await(), second.await()))
        assertFalse(auth.isSignedIn)
        assertNull(vault.tokens)
        assertEquals(1, transport.requests.size)
    }

    @Test
    fun refusedRefreshSignsOut() = runTest {
        vault.tokens = tokens("a")
        val auth = session(FakeTransport(respond(null)))
        auth.restore()
        assertNull(auth.validToken())
        assertFalse(auth.isSignedIn)
        assertNull(vault.tokens)
    }

    @Test
    fun offlineRefreshFallsBackToTheStoredTokenAndKeepsTheSession() = runTest {
        vault.tokens = tokens("a")
        val auth = session(FakeTransport(FakeTransport.Reply.Fail))
        auth.restore()
        assertEquals(tokens("a").token, auth.validToken())
        assertEquals(tokens("a"), vault.tokens)
        assertTrue(auth.isSignedIn)
    }

    @Test
    fun aTokenThatExpiredOfflineIsRefreshedOnceTheNetworkReturns() = runTest {
        val transport = FakeTransport(respond(tokens("a")), FakeTransport.Reply.Fail, respond(tokens("b")))
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        clock.advance(2 * 3_600 * 1000L)
        assertEquals(tokens("a").token, auth.validToken(reconnecting = true))
        assertEquals(tokens("b").token, auth.validToken(reconnecting = true))
        assertEquals(SignInRequest(refreshToken = "refresh-a"), transport.requests.last())
        assertEquals(tokens("b"), vault.tokens)
    }

    @Test
    fun aReconnectRefusedTwiceWithinTwentySecondsForcesARefresh() = runTest {
        vault.tokens = tokens("a")
        val transport = FakeTransport(respond(tokens("b")), respond(tokens("c")))
        val auth = session(transport)
        auth.restore()
        assertEquals(tokens("b").token, auth.validToken(reconnecting = true))
        clock.advance(61_000)
        assertEquals(tokens("b").token, auth.validToken(reconnecting = true))
        clock.advance(1_000)
        assertEquals(tokens("c").token, auth.validToken(reconnecting = true))
        assertEquals(SignInRequest(refreshToken = "refresh-b"), transport.requests.last())
        assertEquals(2, transport.requests.size)
    }

    @Test
    fun aReconnectRightAfterAFreshTokenDoesNotRefreshAgain() = runTest {
        val transport = FakeTransport(respond(tokens("a")))
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        assertEquals(tokens("a").token, auth.validToken(reconnecting = true))
        assertEquals(tokens("a").token, auth.validToken(reconnecting = true))
        assertEquals(1, transport.requests.size)
    }

    @Test
    fun signOutForgetsTheSessionAndTellsTheServer() = runTest {
        val transport = FakeTransport(respond(tokens("a")))
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        var localSignOut = false
        auth.signOut { localSignOut = true }
        assertTrue(localSignOut)
        assertNull(vault.tokens)
        assertNull(auth.validToken())
        assertEquals(listOf(tokens("a").token), transport.signOuts)
    }

    @Test
    fun offlineSignOutSurvivesRelaunchWhenTheVaultCannotBeCleared() = runTest {
        val marker = marker()
        val vault = MemoryVault(tokens("a"), canDelete = false)
        val transport = FakeTransport().apply { failSignOut = true }
        val auth = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        auth.restore()
        assertTrue(auth.isSignedIn)
        auth.signOut()
        assertFalse(auth.isSignedIn)
        assertEquals(SignOutMarker.State.PENDING, marker.state)

        val relaunched = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        relaunched.restore()
        assertFalse(relaunched.isSignedIn)
        assertNull(relaunched.validToken())
        assertTrue(transport.requests.isEmpty())
    }

    @Test
    fun storedTokenHonorsASignOutTheVaultCouldNotForget() = runTest {
        val marker = marker()
        val vault = MemoryVault(tokens("a"), canDelete = false)
        val transport = FakeTransport().apply { failSignOut = true }
        val auth = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        assertEquals(tokens("a").token, auth.storedToken())
        auth.signOut()
        assertNull(auth.storedToken())

        val coldReceiver = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        assertNull(coldReceiver.storedToken())
        assertEquals(tokens("a"), vault.tokens)
        assertTrue(transport.requests.isEmpty())
    }

    @Test
    fun storedTokenIsWithheldWhileTheSignOutMarkerCannotBeRead() = runTest {
        val notADirectory = temporary.newFile("shelvr-marker")
        vault.tokens = tokens("a")
        val auth = session(FakeTransport(), SignOutMarker(File(notADirectory, "pending-sign-out")))
        assertNull(auth.storedToken())
        assertEquals(tokens("a"), vault.tokens)
    }

    @Test
    fun aWarmSessionWithholdsItsBearerOnceTheSignOutMarkerCannotBeRead() = runTest {
        val directory = temporary.newFolder()
        val auth = session(FakeTransport(respond(tokens("a"))), SignOutMarker(File(directory, "pending-sign-out")))
        auth.signIn(SignInCredential.Anonymous)
        assertEquals(tokens("a").token, auth.storedToken())
        directory.delete()
        directory.writeText("")
        assertNull(auth.storedToken())
        assertTrue(auth.isSignedIn)
    }

    @Test
    fun workForTheAccountRunsOnlyWhileTheSessionIsSignedIn() = runTest {
        val marker = marker()
        val vault = MemoryVault(tokens("a"), canDelete = false)
        val transport = FakeTransport().apply { failSignOut = true }
        val auth = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        assertEquals("usera", auth.withAccount { it })
        auth.signOut()
        assertNull(auth.withAccount { it })

        val relaunched = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        assertEquals(SignOutMarker.State.PENDING, marker.state)
        assertNull(relaunched.withAccount { it })
    }

    @Test
    fun aSignInThatStartsDuringWorkThatSawNoAccountWaitsForThatWork() = runBlocking {
        val thread = Dispatchers.IO.limitedParallelism(1)
        val auth = AuthSession(FakeTransport(respond(tokens("b"))), MemoryVault(), null, { clock.now }, this, thread)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val work = async(Dispatchers.Default) {
            auth.withAccount { account ->
                entered.countDown()
                release.await()
                account to auth.isSignedIn
            }
        }
        entered.await()
        val signingIn = async(Dispatchers.Default) { auth.signIn(SignInCredential.Anonymous) }
        try {
            delay(200)
            assertFalse(signingIn.isCompleted)
        } finally {
            release.countDown()
        }
        assertEquals(null to false, work.await())
        signingIn.await()
        assertEquals("userb", auth.withAccount { it })
    }

    @Test
    fun anUnreadableSignOutMarkerRefusesWorkForAHeldSession() = runTest {
        val path = File(temporary.newFolder(), "pending-sign-out")
        vault.tokens = tokens("a")
        val auth = session(FakeTransport(), SignOutMarker(path))
        assertEquals("usera", auth.withAccount { it })
        path.mkdir()
        assertNull(auth.withAccount { it })
    }

    @Test
    fun pendingSignOutIsClearedOnceTheStoredSessionIsDeleted() = runTest {
        val marker = marker()
        marker.record()
        vault.tokens = tokens("a")
        val auth = session(FakeTransport(), marker)
        auth.restore()
        assertFalse(auth.isSignedIn)
        assertNull(vault.tokens)
        assertEquals(SignOutMarker.State.ABSENT, marker.state)
    }

    @Test
    fun signInAfterAPendingSignOutClearsTheMarker() = runTest {
        val marker = marker()
        marker.record()
        val auth = session(FakeTransport(respond(tokens("a"))), marker)
        auth.signIn(SignInCredential.Anonymous)
        assertEquals(SignOutMarker.State.ABSENT, marker.state)
        assertEquals(tokens("a"), vault.tokens)
    }

    @Test
    fun explicitSignInCanPersistANewSessionAfterAnOfflineSignOut() = runTest {
        val marker = marker()
        val vault = MemoryVault(tokens("old"), canDelete = false)
        val transport = FakeTransport(respond(tokens("new"))).apply { failSignOut = true }
        val auth = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        auth.restore()
        auth.signOut()
        assertEquals(SignOutMarker.State.PENDING, marker.state)

        auth.signIn(SignInCredential.Anonymous)
        assertEquals(SignOutMarker.State.ABSENT, marker.state)
        assertEquals(tokens("new"), vault.tokens)
        val relaunched = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        relaunched.restore()
        assertTrue(relaunched.isSignedIn)
    }

    @Test
    fun aSignInThatCannotBeSavedKeepsAPendingSignOut() = runTest {
        val marker = marker()
        val store = MemoryStore()
        val vault = SecretTokenVault(store)
        vault.write(tokens("old"))
        marker.record()
        store.canWrite = false
        val auth = AuthSession(FakeTransport(respond(tokens("new"))), vault, marker, { clock.now }, backgroundScope, confined)
        try {
            auth.signIn(SignInCredential.Anonymous)
            fail()
        } catch (_: AuthSessionException.SessionStorageUnavailable) {
        }
        assertEquals(SignOutMarker.State.PENDING, marker.state)

        val relaunched = AuthSession(FakeTransport(), vault, marker, { clock.now }, backgroundScope, confined)
        relaunched.restore()
        assertFalse(relaunched.isSignedIn)
    }

    @Test
    fun inaccessibleSignOutMarkerLeavesSavedCredentialsIntact() = runTest {
        val directory = temporary.newFolder()
        val path = File(directory, "pending-sign-out").apply { mkdir() }
        val marker = SignOutMarker(path)
        vault.tokens = tokens("old")
        val transport = FakeTransport(respond(tokens("refreshed")))
        val auth = session(transport, marker)
        auth.restore()
        assertFalse(auth.isSignedIn)
        assertEquals(tokens("old"), vault.tokens)

        path.delete()
        auth.restore()
        assertEquals(tokens("refreshed").token, auth.validToken())
        assertEquals(listOf(SignInRequest(refreshToken = "refresh-old")), transport.requests)
    }

    @Test
    fun aStoreThatCannotBeDecryptedIsReportedUnreadableNotEmpty() = runTest {
        val store = MemoryStore()
        SecretTokenVault(store).write(tokens("a"))
        store.canDecrypt = false
        val auth = AuthSession(FakeTransport(), SecretTokenVault(store), marker(), { clock.now }, backgroundScope, confined)
        assertFalse(auth.restore())
        assertFalse(auth.isSignedIn)

        store.canDecrypt = true
        assertTrue(auth.restore())
        assertTrue(auth.isSignedIn)
    }

    @Test
    fun workForTheAccountWaitsWhileTheStoreCannotBeReadInsteadOfRunningSignedOut() = runTest {
        val store = MemoryStore()
        SecretTokenVault(store).write(tokens("a"))
        store.canDecrypt = false
        val auth = AuthSession(FakeTransport(), SecretTokenVault(store), marker(), { clock.now }, backgroundScope, confined)
        val ran = mutableListOf<String?>()
        assertNull(auth.withAccount { ran += it })
        assertEquals(emptyList<String?>(), ran)

        store.canDecrypt = true
        auth.withAccount { ran += it }
        assertEquals(listOf<String?>("usera"), ran)
    }

    @Test
    fun aMarkerThatCannotBeReadIsInaccessibleNotAbsent() = runTest {
        val notADirectory = temporary.newFile()
        val marker = SignOutMarker(File(notADirectory, "pending-sign-out"))
        assertEquals(SignOutMarker.State.INACCESSIBLE, marker.state)
        vault.tokens = tokens("a")
        val auth = session(FakeTransport(), marker)
        auth.restore()
        assertFalse(auth.isSignedIn)
        assertEquals(tokens("a"), vault.tokens)
    }

    @Test
    fun aRefusedSessionStaysSignedOutWhenItsVaultCopyCannotBeDeleted() = runTest {
        val marker = marker()
        val vault = MemoryVault(tokens("a"), canDelete = false)
        val transport = FakeTransport(respond(null), FakeTransport.Reply.Fail)
        val auth = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        auth.restore()
        assertNull(auth.validToken())

        auth.restore()
        assertNull(auth.validToken())
        assertFalse(auth.isSignedIn)
        val relaunched = AuthSession(transport, vault, marker, { clock.now }, backgroundScope, confined)
        relaunched.restore()
        assertFalse(relaunched.isSignedIn)
        assertEquals(1, transport.requests.size)
    }

    @Test
    fun signingOutClearsTheSessionBeforeTellingTheServer() = runTest {
        val gate = CompletableDeferred<Unit>()
        val transport = FakeTransport(respond(tokens("a"))).apply { signOutGate = gate }
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        val signedOut = launch { auth.signOut() }
        runCurrent()
        assertEquals(1, transport.signOuts.size)
        assertFalse(auth.isSignedIn)
        assertNull(vault.tokens)
        gate.complete(Unit)
        signedOut.join()
        assertEquals(listOf(tokens("a").token), transport.signOuts)
    }

    @Test
    fun aSignInWhileTheServerSignsOutKeepsTheNewSession() = runTest {
        val gate = CompletableDeferred<Unit>()
        val transport = FakeTransport(respond(tokens("a")), respond(tokens("b"))).apply { signOutGate = gate }
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        val signedOut = launch { auth.signOut() }
        runCurrent()
        assertEquals(1, transport.signOuts.size)
        auth.signIn(SignInCredential.Anonymous)
        gate.complete(Unit)
        signedOut.join()
        assertEquals(tokens("b"), vault.tokens)
        assertTrue(auth.isSignedIn)
    }

    @Test
    fun aClockSetBackDoesNotKeepARefusedToken() = runTest {
        val transport = FakeTransport(respond(tokens("a")), respond(tokens("b")))
        val auth = session(transport)
        auth.signIn(SignInCredential.Anonymous)
        clock.advance(-3_600_000)
        assertEquals(tokens("a").token, auth.validToken(reconnecting = true))
        clock.advance(1_000)
        assertEquals(tokens("b").token, auth.validToken(reconnecting = true))
    }

    @Test
    fun signInFailsWhenTheVaultCannotStoreTheSession() = runTest {
        val auth = AuthSession(
            FakeTransport(respond(tokens("a"))),
            object : TokenVault {
                override fun read(): AuthTokens? = null

                override fun write(tokens: AuthTokens?): Boolean = false
            },
            null,
            { clock.now },
            backgroundScope,
            confined,
        )
        try {
            auth.signIn(SignInCredential.Anonymous)
            fail()
        } catch (_: AuthSessionException.SessionStorageUnavailable) {
        }
        assertFalse(auth.isSignedIn)
    }

    @Test
    fun tokensNeverPrintTheirSecrets() {
        assertFalse(tokens("a").toString().contains("refresh-a"))
        assertFalse(SignInRequest(refreshToken = "refresh-a").toString().contains("refresh-a"))
        assertFalse(SignInCredential.OAuthCode("google", "code-1", "verifier-1").toString().contains("code-1"))
    }
}
