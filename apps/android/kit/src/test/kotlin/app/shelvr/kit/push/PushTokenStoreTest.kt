package app.shelvr.kit.push

import app.shelvr.kit.auth.MemoryStore
import app.shelvr.kit.auth.jwt
import java.io.IOException
import java.net.URI
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class PushTokenStoreTest {
    private fun generation() = UUID.randomUUID().toString().uppercase()

    @Test
    fun usesTheExpoInstallationAndFcmRequestShape() = runTest {
        val http = FakeHttp()
        val token = ExpoPushRequest.of("app.shelvr.save.preview", "fcm-abc", "1B4E28BA-2FA1-11D2-883F-0016D3CCA427").exchange(http)
        assertEquals("ExponentPushToken[fcm-abc]", token)
        val sent = http.calls.single().body
        assertEquals("fcm", sent["type"]!!.jsonPrimitive.content)
        assertEquals("fcm-abc", sent["deviceToken"]!!.jsonPrimitive.content)
        assertEquals("1b4e28ba-2fa1-11d2-883f-0016d3cca427", sent["deviceId"]!!.jsonPrimitive.content)
        assertEquals("app.shelvr.save.preview", sent["appId"]!!.jsonPrimitive.content)
        assertEquals("false", sent["development"]!!.jsonPrimitive.content)
        assertEquals("c6c97aa7-6676-47a1-8ffc-9a1339c2bc19", sent["projectId"]!!.jsonPrimitive.content)
        assertEquals(setOf("type", "deviceToken", "deviceId", "appId", "development", "projectId"), sent.keys)
    }

    @Test
    fun aFailedExchangeRegistersNothing() = runTest {
        val http = PushHttp { _, _, _ -> PushHttpReply(503, null) }
        try {
            ExpoPushRequest.of("app", "fcm", "id").exchange(http)
            fail("A 503 must not produce a token")
        } catch (_: PushBadResponse) {
        }
    }

    @Test
    fun retirementOnlyRemovesTheOldGenerationWhenTwoAccountsReuseAToken() = runTest {
        val store = memoryStore()
        val current = generation()
        val old = PushRegistrationRecord("reused", generation())
        val replacement = PushRegistrationRecord("reused", current)
        store.write(listOf(old, replacement))
        val order = mutableListOf<String>()
        store.retireStale(current, { order += "suspend" }) {
            assertEquals(old, it)
            order += "unregister"
        }
        assertEquals(listOf("suspend", "unregister"), order)
        assertEquals(listOf(replacement), store.read())
        store.retireStale(current, { fail("The current registration must stay enrolled") }) {
            fail("Unexpected revocation of the new account")
        }
    }

    @Test
    fun failedOfflineCleanupIsRetriedBeforeEnrollingTheNextAccount() = runTest {
        val store = memoryStore()
        val one = PushRegistrationRecord("one", generation())
        val two = PushRegistrationRecord("two", generation())
        store.write(listOf(one, two))
        try {
            store.retireStale(null, {}) { if (it == two) throw IOException("offline") }
            fail("Offline cleanup must fail")
        } catch (_: IOException) {
        }
        assertEquals(listOf(two), store.read())
        val retried = mutableListOf<PushRegistrationRecord>()
        store.retireStale(generation(), {}) { retried += it }
        assertEquals(listOf(two), retried)
        assertTrue(store.read().isEmpty())
    }

    @Test
    fun aRestoredSessionReusesItsRegistrationIdButAnotherSignInDoesNot() {
        val first = PushTokenStore.registrationId(jwt("a", lifetimeSeconds = 20, sub = "account|session1"), "installation")
        assertEquals("56B2AA6D-D615-874C-B7BC-F00FB54FAE2D", first)
        assertEquals(first, PushTokenStore.registrationId(jwt("b", lifetimeSeconds = 40, sub = "account|session1"), "installation"))
        assertNotEquals(first, PushTokenStore.registrationId(jwt("c", sub = "account|session2"), "installation"))
        assertNotEquals(first, PushTokenStore.registrationId(jwt("d", sub = "another|session2"), "installation"))
        assertNotEquals(first, PushTokenStore.registrationId(jwt("e", sub = "account|session1"), "other-installation"))
    }

    @Test
    fun permanentOwnershipRefusalIsNotRetriedAndDropsTheProof() = runTest {
        val store = memoryStore()
        val http = FakeHttp().apply { registerReply = { ownedElsewhere } }
        val transport = PushTransport(URI("https://example.convex.cloud"), http)
        val installation = PushInstallation("id", "secret")
        try {
            PushRetry.run(current = { true }, sleep = { fail("Permanent ownership refusals must not retry") }) {
                store.registerFresh("original", "fcm", generation()) {
                    transport.registerDevice(it, "fcm", installation, "en", "UTC", "new-account")
                }
            }
            fail("The refusal must surface")
        } catch (_: PushOwnedByAnotherAccount) {
        }
        assertTrue(store.read().all { it.nativeDigest == null })
        val register = http.convexCalls.single()
        assertEquals("fcm", register.arg("nativeToken"))
        assertEquals("fcm", register.arg("nativeKind"))
    }

    @Test
    fun transientRefreshFailureKeepsTheLastConfirmedDigestAcrossRelaunch() = runTest {
        val backing = MemoryStore()
        val store = PushTokenStore(backing)
        val session = generation()
        val native = "fcm-42"
        val confirmed = PushRegistrationRecord("current", session, PushDeliveryState.digest(native))
        store.write(listOf(confirmed))
        try {
            store.registerFresh("current", native, session) {
                assertEquals(listOf(confirmed), PushTokenStore(backing).read())
                assertEquals(setOf(confirmed.nativeDigest), PushTokenStore(backing).confirmedDigests(session))
                throw IOException("timed out")
            }
            fail("The timeout must surface")
        } catch (_: IOException) {
        }
        val restored = PushTokenStore(backing).read()
        assertEquals(listOf(confirmed), restored)
        val delivery = PushDeliveryState()
        val paused = delivery.prepare(session, restored.mapNotNull { it.nativeDigest }.toSet())
        val silenced = delivery.receive(native)
        assertTrue(paused && !silenced && delivery.permitsPresentation)
        try {
            store.registerFresh("current", native, session) { throw PushOwnedByAnotherAccount() }
            fail("The refusal must surface")
        } catch (_: PushOwnedByAnotherAccount) {
        }
        assertNull(store.read().first().nativeDigest)
    }

    @Test
    fun aRefreshKeepsTheLiveProofReadableAndARefusalDropsIt() = runTest {
        val backing = MemoryStore()
        val store = PushTokenStore(backing)
        val registration = generation()
        val native = "fcm-42"
        val digest = PushDeliveryState.digest(native)
        store.write(listOf(PushRegistrationRecord("old", registration, digest)))
        try {
            store.registerFresh("new", native, registration) {
                assertEquals(setOf(digest), PushTokenStore(backing).confirmedDigests(registration))
                throw PushOwnedByAnotherAccount()
            }
        } catch (_: PushOwnedByAnotherAccount) {
        }
        assertTrue(store.read().all { it.nativeDigest == null })
        assertTrue(PushTokenStore(backing).confirmedDigests(registration).isEmpty())
    }

    @Test
    fun aConfirmedRegistrationIsStoredBeforeTheRecordsItSupersedesAreRetired() = runTest {
        val store = memoryStore()
        val session = generation()
        val stale = PushRegistrationRecord("old-token", session, PushDeliveryState.digest("old"))
        store.write(listOf(stale))
        store.registerFresh("new-token", "fcm-new", session) { assertEquals(true, it.proofPending) }
        val fresh = PushRegistrationRecord("new-token", session, PushDeliveryState.digest("fcm-new"))
        assertEquals(listOf(stale.copy(superseded = true), fresh), store.read())
        assertEquals(setOf(PushDeliveryState.digest("fcm-new")), store.confirmedDigests(session))
        store.retireSuperseded { throw IOException("offline") }
        assertEquals(listOf(stale.copy(superseded = true), fresh), store.read())
        store.retireStale(session, { fail("A superseded token of this session must not pause delivery") }) {
            throw IOException("still offline")
        }
        assertEquals(setOf(PushDeliveryState.digest("fcm-new")), store.confirmedDigests(session))
        val retired = mutableListOf<PushRegistrationRecord>()
        store.retireStale(session, { fail("A superseded token of this session must not pause delivery") }) { retired += it }
        assertEquals(listOf(stale.copy(superseded = true)), retired)
        assertEquals(listOf(fresh), store.read())
        assertEquals(setOf("8LunX6u5sva1BG7bTM95ZFO0H2aJL40D9Avifpn5DOQ="), setOf(PushDeliveryState.digest("fcm-token")))
    }

    @Test
    fun unreadableRegistrationsSuspendDeliveryBeforeFailing() = runTest {
        val store = PushTokenStore(MemoryStore("not json"))
        var suspended = false
        try {
            store.retireStale(null, { suspended = true }) { fail("Nothing can be revoked") }
            fail("Unreadable records must fail")
        } catch (_: PushStorageUnavailable) {
        }
        assertTrue(suspended)
        assertFalse(PushTokenStore(MemoryStore(canWrite = false)).runCatching { write(emptyList()) }.isSuccess)
    }

    @Test
    fun registrationsThatCannotBeDecryptedKeepTheirRevocationsInsteadOfReadingAsEmpty() = runTest {
        val backing = MemoryStore()
        val store = PushTokenStore(backing)
        val stale = PushRegistrationRecord("old-account", generation())
        store.write(listOf(stale))
        backing.canDecrypt = false
        var suspended = false
        try {
            store.retireStale(generation(), { suspended = true }) { fail("Nothing can be revoked") }
            fail("Undecryptable records must fail")
        } catch (_: PushStorageUnavailable) {
        }
        try {
            store.registerFresh("new", "fcm", generation()) { fail("Nothing may register over unread records") }
            fail("Undecryptable records must fail")
        } catch (_: PushStorageUnavailable) {
        }
        assertTrue(suspended)
        backing.canDecrypt = true
        assertEquals(listOf(stale), store.read())
    }

    @Test
    fun transientRegistrationFailureBacksOffAndRecoversOrStopsOnAccountChange() = runTest {
        val waits = mutableListOf<Int>()
        var count = 0
        PushRetry.run(current = { true }, sleep = { waits += it }) {
            count++
            if (count < 8) throw IOException("offline")
        }
        assertEquals(listOf(2, 4, 8, 16, 32, 60, 60), waits)
        var sameSession = true
        var calls = 0
        try {
            PushRetry.run(current = { sameSession }, sleep = { sameSession = false }) {
                calls++
                throw IOException("offline")
            }
            fail("A changed session must stop the retry")
        } catch (_: CancellationException) {
        }
        assertEquals(1, calls)
    }
}
