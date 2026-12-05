package app.shelvr.kit.platform.push

import java.io.IOException
import java.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class MemoryRegistrations(var records: List<PushRegistration> = emptyList()) : PushRegistrationStore {
    override fun read() = records

    override fun write(records: List<PushRegistration>) {
        this.records = records
    }
}

fun bearer(subject: String, expiration: Long = 20): String {
    val claims = Base64.getUrlEncoder().withoutPadding().encodeToString("""{"sub":"$subject","iat":1,"exp":$expiration}""".toByteArray())
    return "header.$claims.signature"
}

class PushTokenLedgerTest {
    @Test
    fun retirementOnlyRemovesTheOldGenerationWhenTwoAccountsReuseAToken() = runTest {
        val old = PushRegistration("shared", "OLD")
        val replacement = PushRegistration("shared", "CURRENT")
        val store = MemoryRegistrations(listOf(old, replacement))
        val ledger = PushTokenLedger(store)
        val order = mutableListOf<String>()
        ledger.retireStale("CURRENT", suspend = { order += "suspend" }) {
            assertEquals(old, it)
            order += "unregister"
        }
        assertEquals(listOf("suspend", "unregister"), order)
        assertEquals(listOf(replacement), store.records)
        ledger.retireStale("CURRENT", suspend = { fail("The current registration must stay enrolled") }) { fail("Unexpected revocation") }
    }

    @Test
    fun failedOfflineCleanupIsRetriedBeforeEnrollingTheNextAccount() = runTest {
        val one = PushRegistration("one", "A")
        val two = PushRegistration("two", "B")
        val store = MemoryRegistrations(listOf(one, two))
        val ledger = PushTokenLedger(store)
        try {
            ledger.retireStale(null, suspend = {}) { if (it == two) throw IOException("offline") }
            fail("expected the offline failure")
        } catch (_: IOException) {
        }
        assertEquals(listOf(two), store.records)
        val retried = mutableListOf<PushRegistration>()
        ledger.retireStale("C", suspend = {}) { retried += it }
        assertEquals(listOf(two), retried)
        assertTrue(store.records.isEmpty())
    }

    @Test
    fun aRestoredSessionReusesItsRegistrationIdButAnotherSignInDoesNot() {
        val first = PushTokenLedger.registrationId(bearer("account|session1", 20), "installation")
        assertEquals(first, PushTokenLedger.registrationId(bearer("account|session1", 40), "installation"))
        assertNotEquals(first, PushTokenLedger.registrationId(bearer("account|session2", 40), "installation"))
        assertNotEquals(first, PushTokenLedger.registrationId(bearer("another|session2", 40), "installation"))
        assertNotEquals(first, PushTokenLedger.registrationId(bearer("account|session1", 40), "other-installation"))
        assertTrue(Regex("[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[89AB][0-9A-F]{3}-[0-9A-F]{12}").matches(first))
        assertThrows(IllegalStateException::class.java) { PushTokenLedger.registrationId("not-a-jwt", "installation") }
    }

    @Test
    fun aRotatedTokenIsRegisteredBeforeTheOldOneIsRetired() = runTest {
        val store = MemoryRegistrations()
        val ledger = PushTokenLedger(store)
        val calls = mutableListOf<String>()
        ledger.registerFresh("ExponentPushToken[first]", "fcm-1", "R", register = { calls += "register ${it.token}" }) { calls += "unregister ${it.token}" }
        ledger.registerFresh("ExponentPushToken[second]", "fcm-2", "R", register = { calls += "register ${it.token}" }) { calls += "unregister ${it.token}" }
        assertEquals(
            listOf("register ExponentPushToken[first]", "register ExponentPushToken[second]", "unregister ExponentPushToken[first]"),
            calls,
        )
        assertEquals(listOf(PushRegistration("ExponentPushToken[second]", "R", PushTokenLedger.digest("fcm-2"))), store.records)
        assertEquals(setOf(PushTokenLedger.digest("fcm-2")), ledger.verifiedDigests("R"))
    }

    @Test
    fun aTransientFailureKeepsTheLastConfirmedProof() = runTest {
        val confirmed = PushRegistration("current", "R", PushTokenLedger.digest("fcm"))
        val store = MemoryRegistrations(listOf(confirmed))
        val ledger = PushTokenLedger(store)
        try {
            ledger.registerFresh("current", "fcm", "R", register = {
                assertTrue(ledger.verifiedDigests("R").isEmpty())
                throw IOException("timed out")
            }) { fail("Refreshing the same token must not revoke it") }
            fail("expected the timeout")
        } catch (_: IOException) {
        }
        assertEquals(listOf(confirmed), store.records)
    }

    @Test
    fun anOwnershipRefusalDropsTheProofAndRevokesNothing() = runTest {
        val other = PushRegistration("old", "R", PushTokenLedger.digest("fcm-old"))
        val store = MemoryRegistrations(listOf(other))
        val ledger = PushTokenLedger(store)
        try {
            ledger.registerFresh("current", "fcm", "R", register = { throw PushOwnershipException() }) { fail("An ownership refusal must not revoke anything") }
            fail("expected the refusal")
        } catch (_: PushOwnershipException) {
        }
        assertEquals(listOf(other, PushRegistration("current", "R")), store.records)
    }
}

class PushEnrollmentTest {
    private class Devices : PushDevices {
        val registered = mutableMapOf<String, String>()
        val calls = mutableListOf<String>()

        override suspend fun register(registration: PushRegistration, bearer: String) {
            val owner = bearer.substringAfter('.').let { String(Base64.getUrlDecoder().decode(it.substringBefore('.'))) }
                .substringAfter("\"sub\":\"").substringBefore('|')
            if (registered[registration.token]?.let { it != owner } == true) throw PushOwnershipException()
            registered[registration.token] = owner
            calls += "register ${registration.token} for $owner"
        }

        override suspend fun unregister(registration: PushRegistration) {
            registered.remove(registration.token)
            calls += "unregister ${registration.token}"
        }
    }

    private fun enrollment(devices: Devices, store: MemoryRegistrations, silenced: MutableList<Unit> = mutableListOf()) =
        PushEnrollment(PushTokenLedger(store), devices, installSecret = { "installation" }, silence = { silenced += Unit })

    @Test
    fun tokenRotationMovesDeliveryToTheNewTokenOnly() = runTest {
        val devices = Devices()
        val sync = enrollment(devices, MemoryRegistrations())
        sync.sync(bearer("alice|s1"), PushToken("ExponentPushToken[a]", "fcm-a"))
        sync.sync(bearer("alice|s1"), PushToken("ExponentPushToken[b]", "fcm-b"))
        assertEquals(mapOf("ExponentPushToken[b]" to "alice"), devices.registered)
    }

    @Test
    fun switchingAccountsRetiresTheOldAccountBeforeTheNewOneRegisters() = runTest {
        val devices = Devices()
        val silenced = mutableListOf<Unit>()
        val sync = enrollment(devices, MemoryRegistrations(), silenced)
        val token = PushToken("ExponentPushToken[phone]", "fcm")
        sync.sync(bearer("alice|s1"), token)
        sync.sync(bearer("bob|s2"), token)
        assertEquals(
            listOf("register ExponentPushToken[phone] for alice", "unregister ExponentPushToken[phone]", "register ExponentPushToken[phone] for bob"),
            devices.calls,
        )
        assertEquals(mapOf("ExponentPushToken[phone]" to "bob"), devices.registered)
        assertEquals(1, silenced.size)
    }

    @Test
    fun signingOutLeavesNoRegistrationBehind() = runTest {
        val devices = Devices()
        val store = MemoryRegistrations()
        val sync = enrollment(devices, store)
        sync.sync(bearer("alice|s1"), PushToken("ExponentPushToken[phone]", "fcm"))
        assertEquals(PushEnrollment.Outcome.SignedOut, sync.sync(null, null))
        assertTrue(devices.registered.isEmpty())
        assertTrue(store.records.isEmpty())
    }

    @Test
    fun anOfflineSwitchKeepsTheOldRecordUntilItIsRetired() = runTest {
        val devices = Devices()
        val store = MemoryRegistrations()
        val sync = enrollment(devices, store)
        val token = PushToken("ExponentPushToken[phone]", "fcm")
        sync.sync(bearer("alice|s1"), token)
        val offline = object : PushDevices by devices {
            override suspend fun unregister(registration: PushRegistration) = throw IOException("offline")
        }
        try {
            PushEnrollment(PushTokenLedger(store), offline, { "installation" }, {}).sync(bearer("bob|s2"), token)
            fail("expected the offline failure")
        } catch (_: IOException) {
        }
        assertEquals(mapOf("ExponentPushToken[phone]" to "alice"), devices.registered)
        assertEquals(1, store.records.size)
        sync.sync(bearer("bob|s2"), token)
        assertEquals(mapOf("ExponentPushToken[phone]" to "bob"), devices.registered)
    }

    @Test
    fun anOverlappingSwitchWaitsForTheFirstSyncAndTheStaleOneStops() = runTest {
        val devices = Devices()
        val gate = CompletableDeferred<Unit>()
        var session = "alice"
        val slow = object : PushDevices by devices {
            override suspend fun register(registration: PushRegistration, bearer: String) {
                gate.await()
                devices.register(registration, bearer)
            }
        }
        val sync = PushEnrollment(PushTokenLedger(MemoryRegistrations()), slow, { "installation" }, {})
        val token = PushToken("ExponentPushToken[phone]", "fcm")
        val first = async { sync.sync(bearer("alice|s1"), token) { session == "alice" } }
        testScheduler.advanceUntilIdle()
        session = "bob"
        val second = async { sync.sync(bearer("bob|s2"), token) { session == "bob" } }
        val stale = async { sync.sync(bearer("alice|s1"), token) { session == "alice" } }
        gate.complete(Unit)
        first.await()
        second.await()
        assertEquals(PushEnrollment.Outcome.Superseded, stale.await())
        assertEquals(mapOf("ExponentPushToken[phone]" to "bob"), devices.registered)
    }
}
