package app.shelvr.kit.push

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

data class DeviceRegistration(val token: String, val locale: String, val timezone: String)

interface DeviceRegistrar {
    suspend fun register(device: DeviceRegistration)

    suspend fun unregister(token: String)
}

class PushRegistration(
    private val appId: String,
    private val installation: PushInstallation,
    private val exchange: ExpoPushTokenExchange,
    private val registrar: DeviceRegistrar,
    private val locale: () -> String,
    private val timezone: () -> String,
) {
    private val lock = Mutex()
    private var registered: Pair<String, String>? = null

    suspend fun register(userId: String, fcmToken: String): String = lock.withLock {
        val deviceId = withContext(Dispatchers.IO) { installation.id() }
        val expoToken = exchange.exchange(ExpoPushRequest(appId = appId, deviceToken = fcmToken, deviceId = deviceId))
        if (registered != userId to expoToken) {
            registrar.register(DeviceRegistration(expoToken, locale(), timezone()))
            registered = userId to expoToken
        }
        expoToken
    }

    suspend fun unregister() = lock.withLock {
        val token = registered?.second ?: return@withLock
        registered = null
        registrar.unregister(token)
    }

    suspend fun forget() = lock.withLock { registered = null }
}
