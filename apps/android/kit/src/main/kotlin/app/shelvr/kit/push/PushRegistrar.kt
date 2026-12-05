package app.shelvr.kit.push

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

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

    fun blockedFor(generation: String): Boolean = synchronized(delivery) { blocked == generation }

    fun permitsPresentation(fcmToken: String, bearer: String?, sentTo: String?): Boolean {
        val generation = bearer?.let { runCatching { PushTokenStore.registrationId(it, installation().secret) }.getOrNull() }
            ?: return false
        if (sentTo != generation) return false
        synchronized(delivery) {
            if (delivery.hasGeneration) {
                return delivery.generation == generation && delivery.permitsPresentation && delivery.token == fcmToken
            }
        }
        return runCatching { PushDeliveryState.digest(fcmToken) in store.confirmedDigests(generation) }.getOrDefault(false)
    }

    fun receive(fcmToken: String): Boolean {
        val silence = synchronized(delivery) { delivery.receive(fcmToken) }
        if (silence) device.silence()
        return silence
    }

    fun enteredBackground() = synchronized(delivery) { delivery.enteredBackground() }

    fun resumeAfterBackground(): Boolean = synchronized(delivery) { delivery.resumeAfterBackground() }

    fun retryEnrollment() {
        synchronized(delivery) {
            if (delivery.rotationDeferred) delivery.reset()
            blocked = null
        }
    }

    enum class Outcome { SIGNED_OUT, NOT_ALLOWED, BLOCKED, DEFERRED, REGISTERED }

    suspend fun sync(bearer: suspend () -> String?): Outcome = lock.withLock {
        val (current, generation, verified) = PushRetry.run(current = { true }, sleep = sleep) { retire(bearer) }
        when {
            generation == null -> Outcome.SIGNED_OUT
            blockedFor(generation) -> Outcome.BLOCKED
            !device.notificationsAllowed() -> Outcome.NOT_ALLOWED
            else -> try {
                PushRetry.run(current = { !defers(generation) }, sleep = sleep) {
                    submit(current, generation, verified, bearer)
                }
            } catch (_: PushOwnedByAnotherAccount) {
                Outcome.BLOCKED
            } catch (deferred: CancellationException) {
                currentCoroutineContext().ensureActive()
                if (defers(generation)) Outcome.DEFERRED else throw deferred
            }
        }
    }

    private suspend fun retire(bearer: suspend () -> String?): Triple<PushInstallation, String?, Set<String>> {
        try {
            val current = installation()
            val generation = bearer()?.let { PushTokenStore.registrationId(it, current.secret) }
            if (generation == null) suspendEnrollment()
            store.retireStale(generation, ::suspendEnrollment) { transport.unregisterInstallation(it, current) }
            return Triple(current, generation, generation?.let { store.confirmedDigests(it) }.orEmpty())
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
        val silence = synchronized(delivery) {
            delivery.prepare(generation, verified, alreadyRegistered = true).also { delivery.resumeDelivered() }
        }
        if (silence) device.silence()
        val token = synchronized(delivery) { delivery.token } ?: device.fcmToken().also { receive(it) }
        if (defers(generation)) return Outcome.DEFERRED
        if (synchronized(delivery) { delivery.token } != token) throw PushTokenUnavailable()
        val expo = ExpoPushRequest.of(device.appId, token, current.id).exchange(http)
        val signedIn = bearer() ?: throw CancellationException("Signed out")
        if (PushTokenStore.registrationId(signedIn, current.secret) != generation) {
            throw CancellationException("The account changed")
        }
        try {
            store.registerFresh(
                expo,
                token,
                generation,
                register = { transport.registerDevice(it, current, device.locale(), device.timezone(), signedIn) },
                unregister = { transport.unregisterInstallation(it, current) },
            )
        } catch (refused: PushOwnedByAnotherAccount) {
            synchronized(delivery) { blocked = generation }
            suspendEnrollment()
            throw refused
        }
        synchronized(delivery) {
            delivery.confirm(token, generation)
            delivery.resumeDelivered()
        }
        return Outcome.REGISTERED
    }

    private fun defers(generation: String): Boolean = synchronized(delivery) { delivery.defersEnrollment(generation) }

    private fun suspendEnrollment() {
        device.silence()
        synchronized(delivery) { delivery.reset() }
    }
}
