package app.shelvr.kit.push

import app.shelvr.kit.auth.MemoryStore
import app.shelvr.kit.auth.jwt
import java.net.URI
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PushRegistrarTest {
    private val installation = PushInstallation("1b4e28ba-2fa1-11d2-883f-0016d3cca427", "install-secret")
    private val records = MemoryStore()
    private val store = PushTokenStore(records)
    private val http = FakeHttp()
    private val device = FakeDevice()
    private val waits = mutableListOf<Int>()
    private val registrar = PushRegistrar(
        installation = { installation },
        store = store,
        transport = PushTransport(URI("https://amicable-antelope-639.convex.cloud"), http),
        http = http,
        device = device,
        sleep = {
            waits += it
            delay(it * 1_000L)
        },
    )
    private val alice = jwt("alice", sub = "alice|session1")
    private val bob = jwt("bob", sub = "bob|session1")
    private fun registrationOf(bearer: String) = PushTokenStore.registrationId(bearer, installation.secret)
    private fun sentTo(bearer: String?) = bearer?.let(::registrationOf)

    @Test
    fun signingInRegistersTheExpoTokenForThisInstallation() = runTest {
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { alice })
        val register = http.convexCalls.single()
        assertEquals("notifications:registerDevice", register.path)
        assertEquals(alice, register.bearer)
        assertEquals("ExponentPushToken[fcm-1]", register.arg("token"))
        assertEquals("fcm-1", register.arg("nativeToken"))
        assertEquals("fcm", register.arg("nativeKind"))
        assertEquals("android", register.arg("platform"))
        assertEquals("install-secret", register.arg("installSecret"))
        assertEquals(registrationOf(alice), register.arg("registrationId"))
        assertEquals("en", register.arg("locale"))
        assertEquals("Europe/Paris", register.arg("timezone"))
        assertEquals(setOf(PushDeliveryState.digest("fcm-1")), store.confirmedDigests(registrationOf(alice)))
        assertTrue(registrar.permitsPresentation("fcm-1", alice, sentTo(alice)))
        assertFalse(registrar.permitsPresentation("fcm-2", alice, sentTo(alice)))
    }

    @Test
    fun signingOutRevokesTheRegistrationWithoutTheSession() = runTest {
        registrar.sync { alice }
        http.calls.clear()
        assertEquals(PushRegistrar.Outcome.SIGNED_OUT, registrar.sync { null })
        val revoke = http.convexCalls.single()
        assertEquals("notifications:unregisterInstallation", revoke.path)
        assertEquals(null, revoke.bearer)
        assertEquals("ExponentPushToken[fcm-1]", revoke.arg("token"))
        assertEquals(registrationOf(alice), revoke.arg("registrationId"))
        assertTrue(store.read().isEmpty())
        assertFalse(registrar.permitsPresentation("fcm-1", null, sentTo(null)))
        assertTrue(device.silenced > 0)
    }

    @Test
    fun aSignOutDuringARunningRegistrationHidesTheOldAccountsPushesAtOnce() = runTest {
        registrar.sync { alice }
        assertTrue(registrar.permitsPresentation("fcm-1", alice, sentTo(alice)))
        http.registerGate = kotlinx.coroutines.CompletableDeferred()
        val refreshing = launch { registrar.sync { alice } }
        runCurrent()
        assertFalse(refreshing.isCompleted)
        assertTrue(registrar.permitsPresentation("fcm-1", alice, sentTo(alice)))
        assertFalse(registrar.permitsPresentation("fcm-1", null, sentTo(null)))
        assertFalse(registrar.permitsPresentation("fcm-1", bob, sentTo(bob)))
        http.registerGate!!.complete(Unit)
        refreshing.join()
        assertTrue(registrar.permitsPresentation("fcm-1", alice, sentTo(alice)))
    }

    @Test
    fun aSignOutClearsTheTrayWithoutWaitingForARunningRegistration() = runTest {
        registrar.sync { alice }
        http.registerGate = kotlinx.coroutines.CompletableDeferred()
        val refreshing = launch { registrar.sync { alice } }
        runCurrent()
        val before = device.silenced
        registrar.suspendEnrollment()
        assertFalse(refreshing.isCompleted)
        assertEquals(before + 1, device.silenced)
        http.registerGate!!.complete(Unit)
        refreshing.join()
    }

    @Test
    fun anOfflineSignOutKeepsTheRecordAndRevokesItBeforeTheNextAccountRegisters() = runTest {
        registrar.sync { alice }
        http.unregisterFails = { true }
        val signOut = launch { registrar.sync { null } }
        advanceTimeBy(15_000)
        runCurrent()
        assertTrue(waits.isNotEmpty())
        signOut.cancel()
        assertEquals(registrationOf(alice), store.read().single().registrationId)
        assertFalse(registrar.permitsPresentation("fcm-1", bob, sentTo(bob)))
        http.unregisterFails = { false }
        http.calls.clear()
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { bob })
        assertEquals(
            listOf("notifications:unregisterInstallation", "notifications:registerDevice"),
            http.convexCalls.map { it.path },
        )
        assertEquals(registrationOf(alice), http.convexCalls.first().arg("registrationId"))
        assertEquals(registrationOf(bob), store.read().single().registrationId)
    }

    @Test
    fun aSignedOutPassInAFreshProcessRevokesWhatAnOfflineSignOutLeft() = runTest {
        registrar.sync { alice }
        http.unregisterFails = { true }
        val signOut = launch { registrar.sync { null } }
        advanceTimeBy(15_000)
        runCurrent()
        signOut.cancel()
        assertEquals(1, store.read().size)
        http.unregisterFails = { false }
        http.calls.clear()
        val freshProcess = PushRegistrar({ installation }, PushTokenStore(records), PushTransport(URI("https://x"), http), http, FakeDevice())
        assertEquals(PushRegistrar.Outcome.SIGNED_OUT, freshProcess.sync { null })
        val revoke = http.convexCalls.single()
        assertEquals("notifications:unregisterInstallation", revoke.path)
        assertEquals(null, revoke.bearer)
        assertEquals(registrationOf(alice), revoke.arg("registrationId"))
        assertTrue(store.read().isEmpty())
    }

    @Test
    fun aSignOutRevocationRetiresOnlyTheRegistrationsItWasGiven() = runTest {
        registrar.sync { alice }
        val signedOut = store.read().map { it.registrationId }.toSet()
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { bob })
        store.write(store.read() + PushRegistrationRecord("ExponentPushToken[fcm-0]", registrationOf(alice)))
        http.calls.clear()
        registrar.revoke(signedOut)
        assertEquals(listOf(registrationOf(alice)), http.convexCalls.map { it.arg("registrationId") })
        assertEquals(registrationOf(bob), store.read().single().registrationId)
        assertTrue(registrar.permitsPresentation("fcm-1", bob, sentTo(bob)))
    }

    @Test
    fun aSignOutRevocationCoversARegistrationStillInFlight() = runTest {
        val signedOut = registrar.departing(alice)
        assertEquals(setOf(registrationOf(alice)), signedOut)
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { alice })
        http.calls.clear()
        registrar.revoke(signedOut)
        assertEquals(registrationOf(alice), http.convexCalls.single().arg("registrationId"))
        assertTrue(store.read().isEmpty())
    }

    @Test
    fun aSignOutRevocationNamesTheDepartingSessionWhenTheStoreIsUnreadable() = runTest {
        registrar.sync { alice }
        records.canDecrypt = false
        assertEquals(setOf(registrationOf(alice)), registrar.departing(alice))
        assertTrue(registrar.departing(null).isEmpty())
    }

    @Test
    fun aSignOutRevocationKeepsItsRecordUntilTheServerConfirms() = runTest {
        registrar.sync { alice }
        val signedOut = store.read().map { it.registrationId }.toSet()
        http.offline = true
        assertTrue(runCatching { registrar.revoke(signedOut) }.isFailure)
        assertEquals(signedOut, store.read().map { it.registrationId }.toSet())
        http.offline = false
        http.calls.clear()
        registrar.revoke(signedOut)
        assertEquals("notifications:unregisterInstallation", http.convexCalls.single().path)
        assertEquals(registrationOf(alice), http.convexCalls.single().arg("registrationId"))
        assertTrue(store.read().isEmpty())
    }

    @Test
    fun aRegistrationTheServerAcceptedIsKeptWhenLeavingTheAppCancelsThePass() = runTest {
        http.registerGate = kotlinx.coroutines.CompletableDeferred()
        val pass = launch { registrar.sync { alice } }
        runCurrent()
        pass.cancel()
        http.registerGate!!.complete(Unit)
        pass.join()
        assertEquals(1, http.convexCalls.count { it.path == "notifications:registerDevice" })
        assertEquals(setOf(PushDeliveryState.digest("fcm-1")), store.confirmedDigests(registrationOf(alice)))
        assertTrue(registrar.permitsPresentation("fcm-1", alice, sentTo(alice)))
        val coldProcess = PushRegistrar({ installation }, PushTokenStore(records), PushTransport(URI("https://x"), http), http, device)
        assertTrue(coldProcess.permitsPresentation("fcm-1", alice, sentTo(alice)))
    }

    @Test
    fun aTokenOwnedByAnotherAccountBlocksThisSessionWithoutRetrying() = runTest {
        http.registerReply = { ownedElsewhere }
        assertEquals(PushRegistrar.Outcome.BLOCKED, registrar.sync { alice })
        assertTrue(waits.isEmpty())
        assertEquals(PushRegistrar.Outcome.BLOCKED, registrar.sync { alice })
        assertEquals(1, http.convexCalls.size)
        assertFalse(registrar.permitsPresentation("fcm-1", alice, sentTo(alice)))
        registrar.retryEnrollment()
        http.registerReply = { PushHttpReply(200, """{"status":"success"}""") }
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { alice })
    }

    @Test
    fun withoutNotificationPermissionNothingRegistersButStaleRecordsStillGo() = runTest {
        store.write(listOf(PushRegistrationRecord("ExponentPushToken[old]", registrationOf(bob))))
        device.allowed = false
        assertEquals(PushRegistrar.Outcome.NOT_ALLOWED, registrar.sync { alice })
        assertEquals(listOf("notifications:unregisterInstallation"), http.convexCalls.map { it.path })
        assertTrue(store.read().isEmpty())
    }

    @Test
    fun aRotatedTokenIsSilencedUntilItIsRegisteredAgain() = runTest {
        registrar.sync { alice }
        val silencedBefore = device.silenced
        assertTrue(registrar.receive("fcm-2"))
        assertTrue(device.silenced > silencedBefore)
        assertFalse(registrar.permitsPresentation("fcm-2", alice, sentTo(alice)))
        device.token = "fcm-2"
        http.calls.clear()
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { alice })
        assertEquals(
            listOf("ExponentPushToken[fcm-2]", "ExponentPushToken[fcm-1]"),
            http.convexCalls.map { it.arg("token") },
        )
        assertEquals("notifications:unregisterInstallation", http.convexCalls.last().path)
        assertTrue(registrar.permitsPresentation("fcm-2", alice, sentTo(alice)))
    }

    @Test
    fun aColdProcessShowsOnlyPushesConfirmedForTheStoredSession() = runTest {
        registrar.sync { alice }
        val coldProcess = PushRegistrar({ installation }, PushTokenStore(records), PushTransport(URI("https://x"), http), http, device)
        assertTrue(coldProcess.permitsPresentation("fcm-1", alice, sentTo(alice)))
        val aliceAgain = jwt("alice2", sub = "alice|session2")
        assertFalse(coldProcess.permitsPresentation("fcm-1", aliceAgain, sentTo(aliceAgain)))
        assertFalse(coldProcess.permitsPresentation("fcm-1", bob, sentTo(bob)))
        assertFalse(coldProcess.permitsPresentation("fcm-1", null, sentTo(null)))
        assertFalse(coldProcess.permitsPresentation("fcm-other", alice, sentTo(alice)))
    }

    @Test
    fun aLatePushForThePreviousAccountIsRefusedOnceTheTokenMoves() = runTest {
        registrar.sync { alice }
        registrar.sync { null }
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { bob })
        assertTrue(registrar.permitsPresentation("fcm-1", bob, sentTo(bob)))
        assertFalse(registrar.permitsPresentation("fcm-1", bob, sentTo(alice)))
        assertFalse(registrar.permitsPresentation("fcm-1", bob, null))
        val coldProcess = PushRegistrar({ installation }, PushTokenStore(records), PushTransport(URI("https://x"), http), http, device)
        assertFalse(coldProcess.permitsPresentation("fcm-1", bob, sentTo(alice)))
        assertTrue(coldProcess.permitsPresentation("fcm-1", bob, sentTo(bob)))
    }

    @Test
    fun aTappedPushOpensOnlyForTheSessionItWasSentTo() {
        assertTrue(registrar.sentToSession(alice, registrationOf(alice)))
        assertFalse(registrar.sentToSession(bob, registrationOf(alice)))
        assertFalse(registrar.sentToSession(null, registrationOf(alice)))
    }

    @Test
    fun aFailedExpoExchangeBacksOffAndRegistersOnceItRecovers() = runTest {
        http.offline = true
        val sync = async { registrar.sync { alice } }
        advanceTimeBy(15_000)
        runCurrent()
        assertFalse(sync.isCompleted)
        assertEquals(listOf(2, 4, 8), waits.take(3))
        sync.cancel()
        http.offline = false
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { alice })
    }

    @Test
    fun aSameTokenRefreshKeepsAColdReceiverShowingConfirmedPushes() = runTest {
        registrar.sync { alice }
        http.registerGate = kotlinx.coroutines.CompletableDeferred()
        val refreshing = launch { registrar.sync { alice } }
        runCurrent()
        val coldProcess = PushRegistrar({ installation }, PushTokenStore(records), PushTransport(URI("https://x"), http), http, device)
        assertTrue(coldProcess.permitsPresentation("fcm-1", alice, sentTo(alice)))
        http.registerGate!!.complete(Unit)
        refreshing.join()
        assertTrue(coldProcess.permitsPresentation("fcm-1", alice, sentTo(alice)))
    }

    @Test
    fun aRotatedTokenIsShownOnceAcceptedEvenIfTheOldTokenCannotBeRevoked() = runTest {
        registrar.sync { alice }
        registrar.receive("fcm-2")
        device.token = "fcm-2"
        http.unregisterFails = { it == "ExponentPushToken[fcm-1]" }
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { alice })
        assertTrue(waits.isEmpty())
        assertTrue(registrar.permitsPresentation("fcm-2", alice, sentTo(alice)))
        val coldProcess = PushRegistrar({ installation }, PushTokenStore(records), PushTransport(URI("https://x"), http), http, device)
        assertTrue(coldProcess.permitsPresentation("fcm-2", alice, sentTo(alice)))
        assertFalse(coldProcess.permitsPresentation("fcm-1", alice, sentTo(alice)))
        http.unregisterFails = { false }
        http.calls.clear()
        val silencedBefore = device.silenced
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { alice })
        assertEquals("ExponentPushToken[fcm-1]", http.convexCalls.first { it.path == "notifications:unregisterInstallation" }.arg("token"))
        assertEquals(listOf("ExponentPushToken[fcm-2]"), store.read().map { it.token })
        assertEquals(silencedBefore, device.silenced)
    }

    @Test
    fun cancellingARegistrationWhileItReadsTheSessionLeavesTheTrayAlone() = runTest {
        registrar.sync { alice }
        val silencedBefore = device.silenced
        val leaving = launch { registrar.sync { awaitCancellation() } }
        runCurrent()
        leaving.cancel()
        leaving.join()
        assertEquals(silencedBefore, device.silenced)
        assertTrue(registrar.permitsPresentation("fcm-1", alice, sentTo(alice)))
    }

    @Test
    fun aSignOutDuringRegistrationEndsTheRunInsteadOfCancellingTheCaller() = runTest {
        var reads = 0
        assertEquals(PushRegistrar.Outcome.SUPERSEDED, registrar.sync { if (++reads == 1) alice else null })
        assertTrue(waits.isEmpty())
    }

    @Test
    fun aColdLaunchInterruptedWhileReadingTheTokenStillShowsConfirmedPushes() = runTest {
        registrar.sync { alice }
        val coldProcess = PushRegistrar({ installation }, PushTokenStore(records), PushTransport(URI("https://x"), http), http, device)
        device.tokenGate = kotlinx.coroutines.CompletableDeferred()
        val launching = launch { coldProcess.sync { alice } }
        runCurrent()
        launching.cancel()
        launching.join()
        assertTrue(coldProcess.permitsPresentation("fcm-1", alice, sentTo(alice)))
        assertFalse(coldProcess.permitsPresentation("fcm-other", alice, sentTo(alice)))
        assertFalse(coldProcess.permitsPresentation("fcm-1", bob, sentTo(bob)))
    }

    @Test
    fun aRotatedTokenLiftsABlockThatOnlyTheRefusedTokenEarned() = runTest {
        http.registerReply = { ownedElsewhere }
        assertEquals(PushRegistrar.Outcome.BLOCKED, registrar.sync { alice })
        registrar.receive("fcm-1")
        assertEquals(PushRegistrar.Outcome.BLOCKED, registrar.sync { alice })
        http.registerReply = { PushHttpReply(200, """{"status":"success","value":null}""") }
        device.token = "fcm-2"
        registrar.receive("fcm-2")
        assertEquals(PushRegistrar.Outcome.REGISTERED, registrar.sync { alice })
        assertEquals("ExponentPushToken[fcm-2]", http.convexCalls.last { it.path == "notifications:registerDevice" }.arg("token"))
    }

    @Test
    fun aTokenFromTheRotationCallbackWinsOverOneFetchedBeforeIt() = runTest {
        device.tokenGate = kotlinx.coroutines.CompletableDeferred()
        val registering = async { registrar.sync { alice } }
        runCurrent()
        registrar.receive("fcm-2")
        device.tokenGate!!.complete(Unit)
        assertEquals(PushRegistrar.Outcome.REGISTERED, registering.await())
        val register = http.convexCalls.single { it.path == "notifications:registerDevice" }
        assertEquals("ExponentPushToken[fcm-2]", register.arg("token"))
        assertEquals("fcm-2", register.arg("nativeToken"))
        assertTrue(registrar.permitsPresentation("fcm-2", alice, sentTo(alice)))
        assertFalse(registrar.permitsPresentation("fcm-1", alice, sentTo(alice)))
    }

    @Test
    fun aRefusalThatLandsAfterARotationDoesNotBlockTheNewToken() = runTest {
        var refusals = 1
        http.registerReply = {
            if (refusals-- > 0) ownedElsewhere else PushHttpReply(200, """{"status":"success","value":null}""")
        }
        http.registerGate = kotlinx.coroutines.CompletableDeferred()
        val registering = async { registrar.sync { alice } }
        runCurrent()
        registrar.receive("fcm-2")
        http.registerGate!!.complete(Unit)
        assertEquals(PushRegistrar.Outcome.REGISTERED, registering.await())
        assertFalse(registrar.blockedFor(registrationOf(alice)))
        assertEquals("ExponentPushToken[fcm-2]", http.convexCalls.last { it.path == "notifications:registerDevice" }.arg("token"))
        assertTrue(registrar.permitsPresentation("fcm-2", alice, sentTo(alice)))
    }
}
