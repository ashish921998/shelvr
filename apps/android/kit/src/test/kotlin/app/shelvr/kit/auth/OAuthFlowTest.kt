package app.shelvr.kit.auth

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class OAuthFlowTest {
    private val clock = TestClock()
    private val vault = MemoryVault()
    private val pending = MemoryStore()
    private val redirect = "shelvr-preview://auth/callback"

    private fun TestScope.flow(transport: FakeTransport): Pair<AuthSession, OAuthFlow> {
        val session = AuthSession(transport, vault, null, { clock.now }, backgroundScope, confined)
        return session to OAuthFlow(session, redirect, pending, { clock.now }, confined = confined)
    }

    private fun startReply() =
        FakeTransport.Reply.Respond(SignInResponse(redirect = "https://accounts.example/auth", verifier = "verifier-1"))

    @Test
    fun theCallbackExchangesTheCodeWithTheStoredVerifier() = runTest {
        val transport = FakeTransport(startReply(), respond(tokens("a")))
        val (session, flow) = flow(transport)
        assertEquals("https://accounts.example/auth", flow.start("google"))
        assertNotNull(pending.value)
        val outcome = flow.complete("$redirect?code=code-1") { session.signIn(it) }
        assertEquals(OAuthOutcome.SignedIn, outcome)
        assertEquals(
            SignInRequest(provider = "google", params = mapOf("code" to "code-1"), verifier = "verifier-1"),
            transport.requests.last(),
        )
        assertEquals(tokens("a"), vault.tokens)
        assertNull(pending.value)
    }

    @Test
    fun aCallbackAfterProcessDeathUsesTheVerifierFromStorage() = runTest {
        val transport = FakeTransport(startReply(), respond(tokens("a")))
        val (_, first) = flow(transport)
        first.start("apple")
        val (session, relaunched) = flow(transport)
        assertEquals(OAuthOutcome.SignedIn, relaunched.complete("$redirect?code=code-1") { session.signIn(it) })
        assertEquals("apple", transport.requests.last().provider)
        assertTrue(session.isSignedIn)
    }

    @Test
    fun aVerifierThatCannotBeDeletedIsNotExchanged() = runTest {
        val transport = FakeTransport(startReply(), respond(tokens("a")))
        val (session, flow) = flow(transport)
        flow.start("google")
        pending.canWrite = false
        val outcome = flow.complete("$redirect?code=code-1") { session.signIn(it) }
        assertTrue(outcome is OAuthOutcome.Failed)
        assertEquals(1, transport.requests.size)
        assertFalse(session.isSignedIn)
    }

    @Test
    fun aCallbackWithNoPendingVerifierIsIgnored() = runTest {
        val transport = FakeTransport()
        val (session, flow) = flow(transport)
        assertEquals(OAuthOutcome.NoPendingSignIn, flow.complete("$redirect?code=code-1") { session.signIn(it) })
        assertTrue(transport.requests.isEmpty())
        assertFalse(session.isSignedIn)
    }

    @Test
    fun aRepeatedCallbackExchangesOnce() = runTest {
        val transport = FakeTransport(startReply(), respond(tokens("a")))
        val (session, flow) = flow(transport)
        flow.start("google")
        assertEquals(OAuthOutcome.SignedIn, flow.complete("$redirect?code=code-1") { session.signIn(it) })
        assertEquals(OAuthOutcome.NoPendingSignIn, flow.complete("$redirect?code=code-1") { session.signIn(it) })
        assertEquals(2, transport.requests.size)
    }

    @Test
    fun aStaleCallbackIsDroppedWithoutAnExchange() = runTest {
        val transport = FakeTransport(startReply())
        val (session, flow) = flow(transport)
        flow.start("google")
        clock.advance(OAuthFlow.MAX_AGE_MILLIS + 1)
        assertEquals(OAuthOutcome.Stale, flow.complete("$redirect?code=code-1") { session.signIn(it) })
        assertEquals(1, transport.requests.size)
        assertNull(pending.value)
        assertFalse(session.isSignedIn)
    }

    @Test
    fun aCallbackFromAClockThatWentBackwardsIsStale() = runTest {
        val transport = FakeTransport(startReply())
        val (session, flow) = flow(transport)
        flow.start("google")
        clock.advance(-1)
        assertEquals(OAuthOutcome.Stale, flow.complete("$redirect?code=code-1") { session.signIn(it) })
    }

    @Test
    fun cancellingForgetsTheVerifierSoALateCallbackIsIgnored() = runTest {
        val transport = FakeTransport(startReply())
        val (session, flow) = flow(transport)
        flow.start("google")
        assertTrue(flow.cancel())
        assertFalse(flow.cancel())
        assertNull(pending.value)
        assertEquals(OAuthOutcome.NoPendingSignIn, flow.complete("$redirect?code=code-1") { session.signIn(it) })
        assertEquals(1, transport.requests.size)
    }

    @Test
    fun cancellingDuringTheExchangeStoresNoSession() = runTest {
        val gate = CompletableDeferred<SignInResponse>()
        val transport = FakeTransport(startReply(), FakeTransport.Reply.Wait(gate, ignoresCancellation = true))
        val (session, flow) = flow(transport)
        flow.start("google")
        val job = launch { flow.complete("$redirect?code=code-1") { session.signIn(it) } }
        runCurrent()
        job.cancel()
        gate.complete(SignInResponse(tokens = tokens("a")))
        job.join()
        assertNull(vault.tokens)
        assertFalse(session.isSignedIn)
        assertNull(pending.value)
    }

    @Test
    fun aCallbackWithoutACodeIsDenied() = runTest {
        val transport = FakeTransport(startReply())
        val (session, flow) = flow(transport)
        flow.start("google")
        assertEquals(OAuthOutcome.Denied, flow.complete("$redirect?error=access_denied") { session.signIn(it) })
        assertNull(pending.value)
    }

    @Test
    fun aRefusedExchangeFailsAndClearsTheVerifier() = runTest {
        val transport = FakeTransport(startReply(), respond(null))
        val (session, flow) = flow(transport)
        flow.start("google")
        val outcome = flow.complete("$redirect?code=code-1") { session.signIn(it) }
        assertTrue(outcome is OAuthOutcome.Failed)
        assertNull(pending.value)
        assertFalse(session.isSignedIn)
    }

    @Test
    fun otherLinksAreNotCallbacksAndKeepThePendingSignIn() = runTest {
        val transport = FakeTransport(startReply())
        val (session, flow) = flow(transport)
        flow.start("google")
        for (link in listOf("shelvr://auth/callback?code=x", "shelvr-preview://l/abc", "https://tryshelvr.app/auth/callback?code=x")) {
            assertEquals(OAuthOutcome.NotOurs, flow.complete(link) { session.signIn(it) })
        }
        assertNotNull(pending.value)
    }

    @Test
    fun theCodeIsUrlDecoded() = runTest {
        val transport = FakeTransport(startReply(), respond(tokens("a")))
        val (session, flow) = flow(transport)
        flow.start("google")
        flow.complete("$redirect?state=x&code=a%2Fb%3D") { session.signIn(it) }
        assertEquals(mapOf("code" to "a/b="), transport.requests.last().params)
    }

    @Test
    fun startFailsWhenTheVerifierCannotBeStored() = runTest {
        pending.canWrite = false
        val (_, flow) = flow(FakeTransport(startReply()))
        try {
            flow.start("google")
            org.junit.Assert.fail()
        } catch (_: AuthSessionException.SessionStorageUnavailable) {
        }
    }
}
