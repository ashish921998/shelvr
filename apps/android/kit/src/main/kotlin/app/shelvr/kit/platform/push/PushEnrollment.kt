package app.shelvr.kit.platform.push

import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

data class PushToken(val expo: String, val native: String)

interface PushDevices {
    suspend fun register(registration: PushRegistration, bearer: String)

    suspend fun unregister(registration: PushRegistration)
}

class PushEnrollment(
    private val ledger: PushTokenLedger,
    private val devices: PushDevices,
    private val installSecret: () -> String,
    private val silence: () -> Unit,
) {
    sealed interface Outcome {
        data object SignedOut : Outcome

        data object NoToken : Outcome

        data class Registered(val registrationId: String) : Outcome

        data object Superseded : Outcome
    }

    private val lock = Mutex()

    suspend fun sync(bearer: String?, token: PushToken?, current: () -> Boolean = { true }): Outcome = lock.withLock {
        if (!current()) return Outcome.Superseded
        if (bearer == null) {
            ledger.retireStale(keeping = null, suspend = silence, unregister = devices::unregister)
            return Outcome.SignedOut
        }
        val registrationId = PushTokenLedger.registrationId(bearer, installSecret())
        ledger.retireStale(keeping = registrationId, suspend = silence, unregister = devices::unregister)
        if (token == null) return Outcome.NoToken
        if (!current()) return Outcome.Superseded
        ledger.registerFresh(
            token = token.expo,
            nativeToken = token.native,
            registrationId = registrationId,
            register = {
                if (!current()) throw CancellationException("The session changed")
                devices.register(it, bearer)
            },
            unregister = devices::unregister,
        )
        return Outcome.Registered(registrationId)
    }
}
