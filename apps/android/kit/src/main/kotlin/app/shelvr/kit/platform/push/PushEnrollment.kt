package app.shelvr.kit.platform.push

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
    }

    suspend fun sync(bearer: String?, token: PushToken?): Outcome {
        if (bearer == null) {
            ledger.retireStale(keeping = null, suspend = silence, unregister = devices::unregister)
            return Outcome.SignedOut
        }
        val registrationId = PushTokenLedger.registrationId(bearer, installSecret())
        ledger.retireStale(keeping = registrationId, suspend = silence, unregister = devices::unregister)
        if (token == null) return Outcome.NoToken
        ledger.registerFresh(
            token = token.expo,
            nativeToken = token.native,
            registrationId = registrationId,
            register = { devices.register(it, bearer) },
            unregister = devices::unregister,
        )
        return Outcome.Registered(registrationId)
    }
}
