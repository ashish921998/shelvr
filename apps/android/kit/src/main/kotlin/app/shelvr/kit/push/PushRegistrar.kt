package app.shelvr.kit.push

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

interface PushDevice {
    val appId: String

    fun notificationsAllowed(): Boolean

    suspend fun fcmToken(): String

    fun silence()

    fun locale(): String

    fun timezone(): String
}

class PushTokenUnavailable : java.io.IOException("No FCM token")

class PushRegistrar(
    private val installation: () -> PushInstallation,
    private val store: PushTokenStore,
    private val transport: PushTransport,
    private val http: PushHttp,
    private val device: PushDevice,
    private val sleep: suspend (Int) -> Unit = ::waitSeconds,
) {
    private val lock = Mutex()
    private val delivery = PushDeliveryState()
    private var blocked: String? = null
    private var blockedToken: String? = null

    fun blockedFor(generation: String): Boolean = synchronized(delivery) { blocked == generation }

    fun sentToSession(bearer: String?, registration: String): Boolean =
        bearer?.let { runCatching { PushTokenStore.registrationId(it, installation().secret) }.getOrNull() } == registration

    fun permitsPresentation(fcmToken: String, bearer: String?, sentTo: String?): Boolean {
        val generation = bearer?.let { runCatching { PushTokenStore.registrationId(it, installation().secret) }.getOrNull() }
            ?: return false
        if (sentTo != generation) return false
        synchronized(delivery) {
            if (delivery.hasGeneration && delivery.generation != generation) return false
            if (delivery.token != null) return delivery.permitsPresentation && delivery.token == fcmToken
        }
        return runCatching { PushDeliveryState.digest(fcmToken) in store.confirmedDigests(generation) }.getOrDefault(false)
    }

    fun receive(fcmToken: String): Boolean {
        val silence = synchronized(delivery) {
            if (blocked != null && fcmToken != blockedToken) blocked = null
            delivery.receive(fcmToken)
        }
        if (silence) device.silence()
        return silence
    }

    fun retryEnrollment() {
        synchronized(delivery) { blocked = null }
    }

    enum class Outcome { SIGNED_OUT, NOT_ALLOWED, BLOCKED, SUPERSEDED, REGISTERED }

    suspend fun sync(bearer: suspend () -> String?): Outcome = lock.withLock {
        val (current, generation, verified) = PushRetry.run(current = { true }, sleep = sleep) { retire(bearer) }
        when {
            generation == null -> Outcome.SIGNED_OUT
            blockedFor(generation) -> Outcome.BLOCKED
            !device.notificationsAllowed() -> Outcome.NOT_ALLOWED
            else -> try {
                PushRetry.run(current = { true }, sleep = sleep) { submit(current, generation, verified, bearer) }
            } catch (_: PushOwnedByAnotherAccount) {
                Outcome.BLOCKED
            } catch (superseded: CancellationException) {
                currentCoroutineContext().ensureActive()
                Outcome.SUPERSEDED
            }
        }
    }

    fun departing(bearer: String?): Set<String> {
        val session = bearer?.let { runCatching { PushTokenStore.registrationId(it, installation().secret) }.getOrNull() }
        val stored = runCatching { store.read().map { it.registrationId } }.getOrDefault(emptyList())
        return setOfNotNull(session) + stored
    }

    suspend fun revoke(registrations: Set<String>) = lock.withLock {
        val current = installation()
        store.retire(registrations) { transport.unregisterInstallation(it, current) }
    }

    private suspend fun retire(bearer: suspend () -> String?): Triple<PushInstallation, String?, Set<String>> {
        try {
            val current = installation()
            val generation = bearer()?.let { PushTokenStore.registrationId(it, current.secret) }
            if (generation == null) suspendEnrollment()
            store.retireStale(generation, ::suspendEnrollment) { transport.unregisterInstallation(it, current) }
            return Triple(current, generation, generation?.let { store.confirmedDigests(it) }.orEmpty())
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            suspendEnrollment()
            throw error
        }
    }

    private suspend fun submit(
        current: PushInstallation,
        generation: String,
        verified: Set<String>,
        bearer: suspend () -> String?,
    ): Outcome {
        val silence = synchronized(delivery) { delivery.prepare(generation, verified, alreadyRegistered = true) }
        if (silence) device.silence()
        val token = synchronized(delivery) { delivery.token } ?: adopt(device.fcmToken())
        val expo = ExpoPushRequest.of(device.appId, token, current.id).exchange(http)
        val signedIn = bearer() ?: throw CancellationException("Signed out")
        if (PushTokenStore.registrationId(signedIn, current.secret) != generation) {
            throw CancellationException("The account changed")
        }
        try {
            withContext(NonCancellable) {
                store.registerFresh(
                    expo,
                    token,
                    generation,
                    register = { transport.registerDevice(it, token, current, device.locale(), device.timezone(), signedIn) },
                )
                synchronized(delivery) { delivery.confirm(token, generation) }
            }
        } catch (refused: PushOwnedByAnotherAccount) {
            val rotated = synchronized(delivery) {
                val rotated = delivery.token != null && delivery.token != token
                if (!rotated) {
                    blocked = generation
                    blockedToken = token
                }
                rotated
            }
            if (rotated) return submit(current, generation, verified, bearer)
            suspendEnrollment()
            throw refused
        }
        store.retireSuperseded { transport.unregisterInstallation(it, current) }
        return Outcome.REGISTERED
    }

    private fun adopt(fetched: String): String {
        val (silence, token) = synchronized(delivery) {
            val silence = delivery.token == null && delivery.receive(fetched)
            silence to (delivery.token ?: throw PushTokenUnavailable())
        }
        if (silence) device.silence()
        return token
    }

    fun suspendEnrollment() {
        device.silence()
        synchronized(delivery) { delivery.reset() }
    }
}
